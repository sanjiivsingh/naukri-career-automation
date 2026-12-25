import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import type { Browser, Page } from "playwright";
import pkg from "../../package.json" with { type: "json" };
import { getChromium } from "../runtime/playwright-loader.js";
import { autoUpdateIfNeeded } from "../runtime/self-update.js";
import { runAutoApply } from "../apply-jobs.js";
import {
  getOptionalGeolocationOption,
  grantAutomationGeolocation,
  login,
  MINIMIZED_BROWSER_ARGS,
  minimizeBrowserWindow,
  saveDiagnostics,
} from "../browser.js";
import { loadConfig, type AppConfig } from "../config.js";
import { runLinkedInAutomation } from "../linkedin.js";
import { log, logError, logWarn } from "../logger.js";
import { sendRunReport } from "../mailer.js";
import { ProfileManager } from "../profile/profile-manager.js";
import { makeField, type CandidateProfile } from "../profile/profile-schema.js";
import { parseResumePdf } from "../resume-parser.js";
import { resolveResumeDirectory } from "../resume/resume-path-resolver.js";
import {
  detectNaukriNoticePeriodDays,
  listValidResumePdfs,
  renameResumeFromNaukriProfileIfNeeded,
  resolveAndValidateResume,
  syncNaukriProfileFromResume,
  updateResumeOnNaukri,
} from "../resume.js";
import { CredentialManager } from "../security/credential-manager.js";
import {
  getAllJobsForDate,
  getAppliedJobsForDate,
  getLocalDateString,
  getRunSlot,
  hasDailyMarker,
  hasSlotMarker,
  isAutomationPaused,
  writeDailyMarker,
  writeSlotMarker,
} from "../state.js";
import { migrateFromV2IfNeeded } from "../storage/migration-manager.js";
import {
  acquireProcessLock,
  ensureAppPaths,
  getAppPaths,
} from "../storage/storage-manager.js";
import { buildMarketInsights } from "../trends.js";

export type AutomationMode = "semi" | "full";

export interface RunOptions {
  mode: AutomationMode;
  dryRun?: boolean;
  sendReport?: boolean;
  refreshResumeOnly?: boolean;
  profileOnly?: boolean;
  force?: boolean;
}

export async function listResumesForCli(): Promise<{
  dir: string;
  pdfs: Array<{ name: string; fullPath: string; sizeKb: number }>;
}> {
  const paths = await ensureAppPaths(getAppPaths());
  await migrateFromV2IfNeeded(paths);
  const dir = await resolveResumeDirectory();
  const pdfs = await listValidResumePdfs(dir, 500);
  return { dir, pdfs };
}

async function hydrateConfigFromStores(
  base: AppConfig,
  profile: CandidateProfile,
  creds: CredentialManager,
  pathsStateDir: string,
): Promise<AppConfig> {
  const username = (await creds.getSecret("NAUKRI_USERNAME")) ?? base.username;
  const password = (await creds.getSecret("NAUKRI_PASSWORD")) ?? base.password;
  const resendApiKey = (await creds.getSecret("RESEND_API_KEY")) ?? base.resendApiKey;
  const smtpPass = (await creds.getSecret("SMTP_PASS")) ?? base.smtpPass;
  const reportEmail = (await creds.getSecret("REPORT_EMAIL")) ?? base.reportEmail;

  return {
    ...base,
    username,
    password,
    resendApiKey,
    smtpPass,
    reportEmail,
    stateDir: pathsStateDir,
    jobKeywords:
      profile.targetRoles.value && profile.targetRoles.value.length > 0
        ? profile.targetRoles.value
        : base.jobKeywords,
    jobLocations:
      profile.preferredLocations.value && profile.preferredLocations.value.length > 0
        ? profile.preferredLocations.value
        : base.jobLocations,
    experienceYears:
      profile.relevantExperienceYears.value ?? base.experienceYears,
    totalExperienceYears:
      profile.totalExperienceYears.value ?? base.totalExperienceYears,
    noticePeriodDays:
      profile.noticePeriodDays.value ?? base.noticePeriodDays,
    currentCtc: profile.currentCtc.value ?? base.currentCtc,
    expectedCtc: profile.expectedCtc.value ?? base.expectedCtc,
    currentLocation: profile.currentLocation.value ?? base.currentLocation,
    highestQualification:
      profile.highestQualification.value ?? base.highestQualification,
    willingToRelocate:
      profile.willingToRelocate.value ?? base.willingToRelocate,
    holdingOffer: profile.holdingOffer.value ?? base.holdingOffer,
    minMatchScore: profile.automation.minMatchScore || base.minMatchScore,
    jobFreshnessDays: profile.automation.maxFreshnessDays || base.jobFreshnessDays,
    maxAppliesPerDay: profile.automation.naukriDailyCap || base.maxAppliesPerDay,
    linkedinRemoteOnly:
      profile.automation.linkedinRemoteOnly ?? base.linkedinRemoteOnly,
    linkedinLocations:
      profile.automation.linkedinLocations && profile.automation.linkedinLocations.length > 0
        ? profile.automation.linkedinLocations
        : base.linkedinLocations,
    linkedinMaxAppliesPerDay: Math.min(
      50,
      profile.automation.linkedinDailyCap && profile.automation.linkedinDailyCap > 5
        ? profile.automation.linkedinDailyCap
        : base.linkedinMaxAppliesPerDay,
    ),
  };
}

export async function executeAutomationRun(options: RunOptions): Promise<void> {
  const paths = await ensureAppPaths(getAppPaths());
  await migrateFromV2IfNeeded(paths);

  if (!options.dryRun && (await autoUpdateIfNeeded(pkg.version, paths.state))) {
    return;
  }

  const lock = await acquireProcessLock(paths.state);
  let rl: readline.Interface | undefined;
  try {
    const baseConfig = loadConfig();
    if (options.dryRun) baseConfig.dryRun = true;

    const profileManager = new ProfileManager(paths.profile);
    let profileData = await profileManager.load();
    const creds = new CredentialManager(paths.config);
    const config = await hydrateConfigFromStores(
      baseConfig,
      profileData,
      creds,
      paths.state,
    );

    const resumeDir = await resolveResumeDirectory();

    if (!config.automationEnabled) {
      log("Automation disabled (AUTOMATION_ENABLED=false). Exiting cleanly.");
      return;
    }

    if (options.mode === "full" && (await isAutomationPaused(config.stateDir))) {
      log("carauto is PAUSED. Run 'carauto sched enable' or 'carauto resume' to re-enable.");
      return;
    }

    if (!config.username || !config.password) {
      throw new Error("Naukri credentials not configured. Run 'carauto setup' first.");
    }

    const today = getLocalDateString();
    const slot = getRunSlot();
    const fallbackRole = config.jobKeywords[0] ?? "DevOps";

    let selectPdfCallback: ((candidates: string[]) => Promise<string>) | undefined;

    if (options.mode === "semi") {
      rl = readline.createInterface({ input, output });
      selectPdfCallback = async (candidates: string[]) => {
        console.log("\nMultiple valid resume PDFs found:");
        candidates.forEach((name, i) => console.log(`  [${i + 1}] ${name}`));
        const choice = (
          await rl!.question(`Select resume [1-${candidates.length}] (default 1): `)
        ).trim();
        const idx = Math.max(
          0,
          Math.min(candidates.length - 1, (Number(choice) || 1) - 1),
        );
        return candidates[idx];
      };
    }

    let resume = await resolveAndValidateResume(
      resumeDir,
      config.maxResumeKb,
      fallbackRole,
      {
        preferredFilename: profileData.selectedResumePath.value
          ? path.basename(profileData.selectedResumePath.value)
          : undefined,
        selectPdf: selectPdfCallback,
      },
    );

    const parsedResume = await parseResumePdf(resume.resumePath, fallbackRole);
    profileData = profileManager.enrichFromResume(profileData, parsedResume);
    profileData.selectedResumePath = makeField(resume.resumePath, "CONFIRMED", 1);

    if (options.mode === "semi" && rl) {
      console.log(`\nMode: SEMI-AUTOMATION | Resume: ${resume.filename}`);
      console.log(
        `Detected: ${profileData.firstName.value ?? ""} ${profileData.lastName.value ?? ""} | ` +
          `Role: ${profileData.currentRole.value ?? fallbackRole} | Skills: ${parsedResume.skills.length}`,
      );
      const rolesInput = (
        await rl.question(`Target roles [${config.jobKeywords.join(", ")}]: `)
      ).trim();
      if (rolesInput) {
        config.jobKeywords = rolesInput.split(",").map((s) => s.trim()).filter(Boolean);
        profileData.targetRoles = makeField(config.jobKeywords, "CONFIRMED", 1);
      }

      const locInput = (
        await rl.question(`Preferred locations [${config.jobLocations.join(", ")}]: `)
      ).trim();
      if (locInput) {
        config.jobLocations = locInput.split(",").map((s) => s.trim()).filter(Boolean);
        profileData.preferredLocations = makeField(config.jobLocations, "CONFIRMED", 1);
      }
    }

    const screeningCtx = {
      mode: options.mode,
      candidateProfile: profileData,
      profileManager,
      rl,
    };

    await profileManager.save(profileData);

    const isProfileOnly =
      Boolean(options.profileOnly) || Boolean(profileData.automation.profileOnlyMode);
    if (isProfileOnly) {
      config.autoApplyEnabled = false;
      config.linkedinEnabled = false;
      log("Mode: Resume & Profile Update Only (job applications disabled).");
    }

    const forceRun = Boolean(options.force);
    const resumeDoneToday = !forceRun && (await hasDailyMarker(config.stateDir, "resume", today));
    const applyDoneThisSlot = !forceRun && (await hasSlotMarker(config.stateDir, "apply", today, slot));
    const linkedinDoneThisSlot =
      !forceRun &&
      (await hasSlotMarker(config.stateDir, "linkedin", today, slot));

    if (
      !forceRun &&
      !options.refreshResumeOnly &&
      options.mode === "full" &&
      (!config.resumeUpdateEnabled || resumeDoneToday) &&
      (!config.autoApplyEnabled || applyDoneThisSlot) &&
      (!config.linkedinEnabled || linkedinDoneThisSlot)
    ) {
      log(`All enabled tasks already completed for ${today} (${slot.toUpperCase()} slot).`);
      return;
    }

    let resumeStatus = resumeDoneToday ? "Already updated earlier today" : "Skipped";
    let naukriAppliedThisRun = 0;
    let linkedinAppliedThisRun = 0;
    const runErrors: string[] = [];
    const performedActions: string[] = [
      `Resume validated/standardized: ${resume.filename}`,
    ];

    const needsNaukri =
      options.refreshResumeOnly ||
      (config.resumeUpdateEnabled && !resumeDoneToday) ||
      (config.autoApplyEnabled && (!applyDoneThisSlot || options.mode === "semi"));

    if (needsNaukri) {
      let browser: Browser | undefined;
      let page: Page | undefined;

      try {
        browser = await getChromium().launch({
          headless: config.headless,
          args: !config.headless && config.minimized ? MINIMIZED_BROWSER_ARGS : [],
        });
        const context = await browser.newContext({
          viewport: { width: 1440, height: 1000 },
          ...getOptionalGeolocationOption(),
        });
        await grantAutomationGeolocation(context, ["https://www.naukri.com"]);
        page = await context.newPage();
        page.setDefaultTimeout(15000);

        if (!config.headless && config.minimized) {
          await minimizeBrowserWindow(context, page);
        }

        await login(page, config);

        if (resume.usedFallbackName) {
          resume = await renameResumeFromNaukriProfileIfNeeded(
            page,
            resume,
            fallbackRole,
          );
        }

        if (options.refreshResumeOnly || (config.resumeUpdateEnabled && !resumeDoneToday)) {
          await updateResumeOnNaukri(page, resume);
          performedActions.push(`Uploaded resume on Naukri: ${resume.filename}`);
          if (isProfileOnly) {
            const syncActions = await syncNaukriProfileFromResume(
              page,
              parsedResume,
              config.experienceYears,
            );
            performedActions.push(...syncActions);
          }
          if (!process.env.NOTICE_PERIOD_DAYS) {
            const detectedNotice = await detectNaukriNoticePeriodDays(page);
            if (detectedNotice !== null) {
              config.noticePeriodDays = detectedNotice;
              log(`Detected Naukri profile notice period: ${detectedNotice} days.`);
            }
          }
          if (!config.dryRun) {
            await writeDailyMarker(config.stateDir, "resume", today);
          }
          resumeStatus = "Updated successfully";
        }

        if (isProfileOnly) {
          performedActions.push("Job applications: Skipped (Resume & Profile Update Only mode)");
        }

        if (!options.refreshResumeOnly && config.autoApplyEnabled && (!applyDoneThisSlot || options.mode === "semi")) {
          const summary = await runAutoApply(context, page, parsedResume, config, screeningCtx);
          naukriAppliedThisRun = summary.applied;
          log(
            `Naukri summary: searched=${summary.searched}, eligible=${summary.eligible}, ` +
              `applied=${summary.applied}, skippedExternal=${summary.skippedExternal}, ` +
              `skippedQuestionnaire=${summary.skippedQuestionnaire}, failed=${summary.failed}`,
          );
          if (!config.dryRun) {
            await writeSlotMarker(config.stateDir, "apply", today, slot);
          }
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        runErrors.push(`Naukri: ${msg}`);
        await saveDiagnostics(paths.logs, page, error, {
          resumeFilename: resume.filename,
        });
        logError(msg);
        process.exitCode = 1;
      } finally {
        await browser?.close().catch(() => {});
      }
    }

    if (
      !options.refreshResumeOnly &&
      config.linkedinEnabled &&
      (!linkedinDoneThisSlot || options.mode === "semi")
    ) {
      try {
        const before = (await getAppliedJobsForDate(config.stateDir, today)).filter(
          (j) => j.jobId.startsWith("li:"),
        ).length;
        await runLinkedInAutomation(resume, parsedResume, config, screeningCtx);
        const after = (await getAppliedJobsForDate(config.stateDir, today)).filter(
          (j) => j.jobId.startsWith("li:"),
        ).length;
        linkedinAppliedThisRun = Math.max(0, after - before);
        if (!config.dryRun) {
          await writeSlotMarker(config.stateDir, "linkedin", today, slot);
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        runErrors.push(`LinkedIn: ${msg}`);
        logWarn(`LinkedIn automation warning: ${msg}`);
      }
    }

    if (!config.dryRun && !options.refreshResumeOnly) {
      const appliedToday = await getAppliedJobsForDate(config.stateDir, today);
      const allJobsToday = await getAllJobsForDate(config.stateDir, today);
      const marketInsights = await buildMarketInsights(
        config.stateDir,
        parsedResume,
        today,
      );
      const sent = await sendRunReport(config, {
        date: today,
        slot,
        resumeFilename: resume.filename,
        resumeStatus,
        naukriAppliedThisRun,
        linkedinAppliedThisRun,
        appliedToday,
        allJobsToday,
        marketInsights,
        errors: runErrors,
        profileOnlyMode: isProfileOnly,
        performedActions,
      });
      if (sent) {
        await writeDailyMarker(config.stateDir, "email", today);
      }
    }
  } finally {
    rl?.close();
    await lock.release();
  }
}
