import { chromium, type Browser, type Page } from "playwright";
import { runAutoApply } from "./apply-jobs.js";
import {
  login,
  MINIMIZED_BROWSER_ARGS,
  minimizeBrowserWindow,
  saveDiagnostics,
} from "./browser.js";
import { loadConfig } from "./config.js";
import { runLinkedInAutomation } from "./linkedin.js";
import { log, logError } from "./logger.js";
import { sendRunReport } from "./mailer.js";
import { parseResumePdf } from "./resume-parser.js";
import {
  detectNaukriNoticePeriodDays,
  renameResumeFromNaukriProfileIfNeeded,
  resolveAndValidateResume,
  updateResumeOnNaukri,
} from "./resume.js";
import {
  ensureStateDir,
  getAllJobsForDate,
  getAppliedJobsForDate,
  getLocalDateString,
  getRunSlot,
  hasDailyMarker,
  hasSlotMarker,
  isAutomationPaused,
  writeDailyMarker,
  writeSlotMarker,
} from "./state.js";
import { buildMarketInsights } from "./trends.js";

async function main(): Promise<void> {
  const config = loadConfig();
  await ensureStateDir(config.stateDir);

  if (!config.automationEnabled) {
    log("AUTOMATION_ENABLED=false in .env. Exiting cleanly.");
    return;
  }

  if (await isAutomationPaused(config.stateDir)) {
    log("Automation is PAUSED (stop flag present). Run 'npm run resume-schedule' to re-enable.");
    return;
  }

  if (!config.username || !config.password) {
    throw new Error("Set NAUKRI_USERNAME and NAUKRI_PASSWORD in .env (or run 'npm run setup').");
  }

  const today = getLocalDateString();
  const slot = getRunSlot();
  const resumeDoneToday = await hasDailyMarker(config.stateDir, "resume", today);
  const applyDoneThisSlot = await hasSlotMarker(config.stateDir, "apply", today, slot);
  const linkedinDoneThisSlot = await hasSlotMarker(config.stateDir, "linkedin", today, slot);

  if (
    (!config.resumeUpdateEnabled || resumeDoneToday) &&
    (!config.autoApplyEnabled || applyDoneThisSlot) &&
    (!config.linkedinEnabled || linkedinDoneThisSlot)
  ) {
    log(`All enabled tasks already completed for ${today} (${slot.toUpperCase()} slot).`);
    return;
  }

  const fallbackRole = config.jobKeywords[0] ?? "DevOps";
  let resume = await resolveAndValidateResume(
    config.resumeDir,
    config.maxResumeKb,
    fallbackRole,
  );
  const profile = await parseResumePdf(resume.resumePath, fallbackRole);
  log(
    `Parsed resume profile: roles=[${profile.roleTerms.join(", ")}], skills=${profile.skills.length} | Slot=${slot.toUpperCase()}`,
  );

  let resumeStatus = resumeDoneToday ? "Already updated earlier today" : "Skipped";
  let naukriAppliedThisRun = 0;
  let linkedinAppliedThisRun = 0;
  const runErrors: string[] = [];

  const needsNaukri =
    (config.resumeUpdateEnabled && !resumeDoneToday) ||
    (config.autoApplyEnabled && !applyDoneThisSlot);

  if (needsNaukri) {
    let browser: Browser | undefined;
    let page: Page | undefined;

    try {
      browser = await chromium.launch({
        headless: config.headless,
        args: !config.headless && config.minimized ? MINIMIZED_BROWSER_ARGS : [],
      });
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        permissions: ["geolocation"],
        geolocation: { latitude: 28.4595, longitude: 77.0266 },
      });
      await context.grantPermissions(["geolocation"], {
        origin: "https://www.naukri.com",
      });
      page = await context.newPage();
      page.setDefaultTimeout(15000);

      if (!config.headless && config.minimized) {
        await minimizeBrowserWindow(context, page);
      }

      await login(page, config);

      if (resume.usedFallbackName) {
        resume = await renameResumeFromNaukriProfileIfNeeded(page, resume, fallbackRole);
      }

      if (config.resumeUpdateEnabled && !resumeDoneToday) {
        await updateResumeOnNaukri(page, resume);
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
        log("Daily resume update completed.");
      }

      if (config.autoApplyEnabled && !applyDoneThisSlot) {
        const summary = await runAutoApply(context, page, profile, config);
        naukriAppliedThisRun = summary.applied;
        log(
          `Auto-apply summary: searched=${summary.searched}, eligible=${summary.eligible}, ` +
            `applied=${summary.applied}, skippedExternal=${summary.skippedExternal}, ` +
            `skippedQuestionnaire=${summary.skippedQuestionnaire}, skippedLowMatch=${summary.skippedLowMatch}, ` +
            `alreadyApplied=${summary.alreadyApplied}, failed=${summary.failed}, dryRun=${summary.dryRun}`,
        );
        if (!config.dryRun) {
          await writeSlotMarker(config.stateDir, "apply", today, slot);
        }
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      runErrors.push(`Naukri: ${msg}`);
      if (config.resumeUpdateEnabled && !resumeDoneToday && resumeStatus === "Skipped") {
        resumeStatus = `Failed (${msg})`;
      }
      await saveDiagnostics(config.artifactsDir, page, error, {
        resumeFilename: resume.filename,
      });
      logError(msg);
      process.exitCode = 1;
    } finally {
      await browser?.close().catch(() => {});
    }
  } else {
    log(`Naukri tasks already completed for ${today} (${slot.toUpperCase()} slot).`);
  }

  if (config.linkedinEnabled && !linkedinDoneThisSlot && process.exitCode !== 1) {
    try {
      const before = (await getAppliedJobsForDate(config.stateDir, today)).filter((j) =>
        j.jobId.startsWith("li:"),
      ).length;
      await runLinkedInAutomation(resume, profile, config);
      const after = (await getAppliedJobsForDate(config.stateDir, today)).filter((j) =>
        j.jobId.startsWith("li:"),
      ).length;
      linkedinAppliedThisRun = Math.max(0, after - before);
      if (!config.dryRun) {
        await writeSlotMarker(config.stateDir, "linkedin", today, slot);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      runErrors.push(`LinkedIn: ${msg}`);
      logError(`LinkedIn automation error: ${msg}`);
    }
  } else if (linkedinDoneThisSlot) {
    log(`LinkedIn automation already completed for ${today} (${slot.toUpperCase()} slot).`);
  }

  if (!config.dryRun) {
    const forceReport = process.argv.includes("--send-report");
    const emailSentToday = await hasDailyMarker(config.stateDir, "email", today);
    const shouldSendDailyEmail =
      forceReport || (slot === "pm" && !emailSentToday);

    if (shouldSendDailyEmail) {
      const appliedToday = await getAppliedJobsForDate(config.stateDir, today);
      const allJobsToday = await getAllJobsForDate(config.stateDir, today);
      const marketInsights = await buildMarketInsights(config.stateDir, profile, today);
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
      });
      if (sent) {
        await writeDailyMarker(config.stateDir, "email", today);
      }
    } else {
      log(
        emailSentToday
          ? `Daily email report already sent today (${today}).`
          : `Deferring daily email report to PM run (${today}). Pass --send-report to send now.`,
      );
    }
  }
}

main().catch((error) => {
  logError(`Unexpected error: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
