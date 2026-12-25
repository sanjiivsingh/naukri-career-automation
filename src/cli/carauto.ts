#!/usr/bin/env node
import { copyFile, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import pkg from "../../package.json" with { type: "json" };
import { loadConfig } from "../config.js";
import { loginLinkedInInteractive } from "../linkedin.js";
import {
  loadUnansweredQuestions,
  removeUnansweredQuestion,
} from "../application/unanswered-store.js";
import { sendRunReport } from "../mailer.js";
import { executeAutomationRun, listResumesForCli } from "../modes/runner.js";
import { ProfileManager } from "../profile/profile-manager.js";
import { makeField, type CandidateProfile } from "../profile/profile-schema.js";
import { parseResumePdf } from "../resume-parser.js";
import { resolveAndValidateResume } from "../resume.js";
import { resolveResumeDirectory } from "../resume/resume-path-resolver.js";
import { getBrowserStatus, installBrowser } from "../runtime/browser-manager.js";
import { selfUpdateFromRelease } from "../runtime/self-update.js";
import {
  disableSchedule,
  enableSchedule,
  isScheduleActive,
  removePauseFlag,
  type ScheduleKind,
} from "../scheduler.js";
import { CredentialManager, maskCompletely } from "../security/credential-manager.js";
import {
  countAppliedToday,
  ensureStateDir,
  getAllJobsForDate,
  getAppliedJobsForDate,
  getLocalDateString,
  hasDailyMarker,
  hasSlotMarker,
  isAutomationPaused,
  loadAppliedJobs,
} from "../state.js";
import { migrateFromV2IfNeeded } from "../storage/migration-manager.js";
import { ensureAppPaths, getAppPaths } from "../storage/storage-manager.js";
import { buildMarketInsights } from "../trends.js";
import {
  fail,
  heading,
  ok,
  printAbout,
  printHelp,
  printWelcomeBanner,
  warn,
} from "./formatters.js";
import { promptSecret, promptText } from "./prompts.js";

const VERSION = pkg.version;

function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    result[trimmed.slice(0, eqIndex).trim()] = trimmed.slice(eqIndex + 1).trim();
  }
  return result;
}

function validateHHMMList(val: string): string | null {
  const parts = val.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return "Enter at least one time in HH:MM format (e.g. 09:00)";
  for (const p of parts) {
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p)) {
      return `Invalid time "${p}". Use 24-hour HH:MM format (e.g. 09:00 or 21:30).`;
    }
  }
  return null;
}

async function promptScheduleConfig(
  rl: readline.Interface,
  profile: CandidateProfile,
): Promise<void> {
  heading("Schedule Configuration");
  console.log("Choose when carauto should run:");
  console.log("  [1] Manual execution only");
  console.log("  [2] Once daily");
  console.log("  [3] Twice daily");
  console.log("  [4] On computer startup/login");
  console.log("  [5] Startup/login + daily execution (recommended — catches up once if PC was off)");
  console.log("  [6] Custom schedule (custom times + days of week)");

  const kindMap: Record<string, ScheduleKind> = {
    "1": "manual",
    "2": "once",
    "3": "twice",
    "4": "startup",
    "5": "startup_daily",
    "6": "custom",
  };
  const currentNum =
    Object.entries(kindMap).find(([, v]) => v === profile.automation.scheduleKind)?.[0] ?? "5";

  const choice = await promptText(rl, "Select schedule option [1-6]", {
    defaultValue: currentNum,
    required: true,
    validate: (v) => (kindMap[v] ? null : "Enter a number from 1 to 6."),
  });
  const kind = kindMap[choice];
  profile.automation.scheduleKind = kind;

  if (kind === "once") {
    const t = await promptText(rl, "Daily run time (HH:MM)", {
      defaultValue: profile.automation.scheduleTimes[0] || "09:00",
      required: true,
      validate: validateHHMMList,
    });
    profile.automation.scheduleTimes = [t.split(",")[0].trim()];
    profile.automation.scheduleDaysOfWeek = [];
  } else if (kind === "twice" || kind === "startup_daily") {
    const defTimes =
      profile.automation.scheduleTimes.length >= 2
        ? profile.automation.scheduleTimes.slice(0, 2).join(", ")
        : "09:00, 21:00";
    const t = await promptText(rl, "Two daily run times (HH:MM, HH:MM)", {
      defaultValue: defTimes,
      required: true,
      validate: validateHHMMList,
    });
    profile.automation.scheduleTimes = t.split(",").map((s) => s.trim()).filter(Boolean);
    profile.automation.scheduleDaysOfWeek = [];
  } else if (kind === "custom") {
    const t = await promptText(rl, "Run times (comma-separated HH:MM)", {
      defaultValue: profile.automation.scheduleTimes.join(", ") || "09:00, 21:00",
      required: true,
      validate: validateHHMMList,
    });
    profile.automation.scheduleTimes = t.split(",").map((s) => s.trim()).filter(Boolean);
    const days = await promptText(
      rl,
      "Days of week (0=Sun..6=Sat, comma-separated, blank = every day)",
      {
        defaultValue: profile.automation.scheduleDaysOfWeek.join(",") || "",
      },
    );
    profile.automation.scheduleDaysOfWeek = days
      ? days
          .split(",")
          .map((d) => Number(d.trim()))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      : [];
  } else {
    profile.automation.scheduleTimes = [];
    profile.automation.scheduleDaysOfWeek = [];
  }

  const sysTz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  profile.automation.timezone = await promptText(rl, "Timezone", {
    defaultValue: profile.automation.timezone || sysTz,
    required: true,
  });
}

function normalizeUserPath(raw: string): string {
  let cleaned = raw.trim().replace(/^['"]|['"]$/g, "");
  // Unescape Finder drag-and-drop backslash spaces on macOS/Linux
  if (process.platform !== "win32") {
    cleaned = cleaned.replace(/\\ /g, " ");
  }
  if (cleaned === "~" || cleaned.startsWith("~/") || cleaned.startsWith("~\\")) {
    cleaned = path.join(os.homedir(), cleaned.slice(2));
  }
  return path.resolve(cleaned);
}

async function scanCommonResumeFolders(): Promise<
  Array<{ name: string; folder: string; fullPath: string; sizeKb: string; mtimeMs: number }>
> {
  const home = os.homedir();
  const folders = ["Downloads", "Desktop", "Documents"];
  const found: Array<{
    name: string;
    folder: string;
    fullPath: string;
    sizeKb: string;
    mtimeMs: number;
  }> = [];

  for (const folder of folders) {
    const dir = path.join(home, folder);
    try {
      const entries = await readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !/\.pdf$/i.test(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        const st = await stat(fullPath).catch(() => null);
        if (!st || st.size === 0) continue;
        found.push({
          name: entry.name,
          folder,
          fullPath,
          sizeKb: (st.size / 1024).toFixed(1),
          mtimeMs: st.mtimeMs,
        });
      }
    } catch {
      // Folder may not exist or lack permission
    }
  }

  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 12);
}

async function cmdSetup(): Promise<void> {
  printWelcomeBanner(VERSION);
  const paths = await ensureAppPaths(getAppPaths());
  const migration = await migrateFromV2IfNeeded(paths);
  if (migration.migrated && migration.itemsCopied.length > 0) {
    ok(`Migrated existing data into ${paths.root}`);
  }

  const projectDir = process.cwd();
  const envPath = path.join(projectDir, ".env");
  const existing = parseEnvFile(await readFile(envPath, "utf8").catch(() => ""));

  const creds = new CredentialManager(paths.config);
  const profileManager = new ProfileManager(paths.profile);
  const profile = await profileManager.load();

  const existingUser = (await creds.getSecret("NAUKRI_USERNAME")) || existing.NAUKRI_USERNAME || "";
  const existingPass = (await creds.getSecret("NAUKRI_PASSWORD")) || existing.NAUKRI_PASSWORD || "";
  const existingEmail = (await creds.getSecret("REPORT_EMAIL")) || existing.REPORT_EMAIL || "";
  const existingResend = (await creds.getSecret("RESEND_API_KEY")) || existing.RESEND_API_KEY || "";

  let rl = readline.createInterface({ input, output });
  try {
    heading("1. Credentials (stored securely in OS Keychain / encrypted store)");
    const username = await promptText(rl, "Naukri Email / Username", {
      defaultValue: existingUser,
      required: true,
    });
    rl.close();

    const passwordInput = await promptSecret("Naukri Password (required)", Boolean(existingPass));
    const password = passwordInput || existingPass;
    if (!password) {
      fail("Naukri password is required.");
      process.exitCode = 1;
      return;
    }

    await creds.setSecret("NAUKRI_USERNAME", username);
    await creds.setSecret("NAUKRI_PASSWORD", password);

    rl = readline.createInterface({ input, output });
    heading("2. Daily Email Digest (optional)");
    console.log("  Resend sends your daily job summary email without needing a Gmail App Password.");
    console.log("  Create a free API key at: https://resend.com/api-keys");
    const reportEmail = await promptText(rl, "Report Email", {
      defaultValue: existingEmail,
      required: false,
      validate: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "Enter a valid email address."),
    });
    rl.close();

    if (reportEmail) {
      const resendInput = await promptSecret(
        "Resend API Key (paste from https://resend.com/api-keys, Enter to skip)",
        Boolean(existingResend),
      );
      const resendKey = resendInput || existingResend;
      await creds.setSecret("REPORT_EMAIL", reportEmail);
      if (resendKey) {
        if (!resendKey.startsWith("re_")) {
          warn("Resend API keys typically start with 're_'. Saving anyway.");
        }
        await creds.setSecret("RESEND_API_KEY", resendKey);
      }
    }

    rl = readline.createInterface({ input, output });
    heading("3. Resume & Profile Preferences");
    const resumeDir = await resolveResumeDirectory();
    console.log(`  Resume directory: ${resumeDir}`);
    let { pdfs } = await listResumesForCli();
    if (pdfs.length === 0) {
      warn(`No valid PDF found in ${resumeDir}.`);
      const nearby = await scanCommonResumeFolders();
      let chosenPath = "";
      if (nearby.length > 0) {
        console.log("  Found PDF files in your folders:");
        nearby.forEach((f, idx) =>
          console.log(`    [${idx + 1}] ${f.name} (${f.folder}, ${f.sizeKb} KiB)`),
        );
        const customOpt = nearby.length + 1;
        const skipOpt = nearby.length + 2;
        console.log(`    [${customOpt}] Enter custom path or drag & drop PDF`);
        console.log(`    [${skipOpt}] Skip for now`);
        const pick = await promptText(rl, `Select resume [1-${skipOpt}]`, {
          defaultValue: "1",
          required: true,
          validate: (v) => {
            const n = Number(v);
            return Number.isInteger(n) && n >= 1 && n <= skipOpt
              ? null
              : `Enter 1-${skipOpt}.`;
          },
        });
        const n = Number(pick);
        if (n <= nearby.length) {
          chosenPath = nearby[n - 1].fullPath;
        } else if (n === customOpt) {
          chosenPath = await promptText(
            rl,
            "Drag & drop or paste path to your resume PDF (Enter to skip)",
            { required: false },
          );
        }
      } else {
        chosenPath = await promptText(
          rl,
          "Drag & drop or paste path to your resume PDF (Enter to add later)",
          { required: false },
        );
      }
      if (chosenPath) {
        const cleaned = normalizeUserPath(chosenPath);
        if (existsSync(cleaned) && /\.pdf$/i.test(cleaned)) {
          const dest = path.join(resumeDir, path.basename(cleaned));
          await copyFile(cleaned, dest);
          ok(`Copied resume to ${dest}`);
          pdfs = (await listResumesForCli()).pdfs;
        } else {
          warn(`File not found or not a PDF: ${cleaned}`);
        }
      }
    }

    if (pdfs.length === 1) {
      ok(`Detected resume: ${pdfs[0].name} (${pdfs[0].sizeKb} KiB)`);
      profile.selectedResumePath = makeField(pdfs[0].fullPath, "CONFIRMED", 1);
    } else if (pdfs.length > 1) {
      console.log("  Multiple resumes found:");
      pdfs.forEach((p, idx) => console.log(`    [${idx + 1}] ${p.name} (${p.sizeKb} KiB)`));
      const pick = await promptText(rl, `Select active resume [1-${pdfs.length}]`, {
        defaultValue: "1",
        required: true,
        validate: (v) => {
          const n = Number(v);
          return Number.isInteger(n) && n >= 1 && n <= pdfs.length
            ? null
            : `Enter 1-${pdfs.length}.`;
        },
      });
      profile.selectedResumePath = makeField(pdfs[Number(pick) - 1].fullPath, "CONFIRMED", 1);
    }

    const keywords = await promptText(rl, "Target Roles / Keywords (comma-separated)", {
      defaultValue:
        profile.targetRoles.value?.join(", ") ||
        existing.JOB_KEYWORDS ||
        "DevSecOps,DevOps,Cloud Engineer,Azure DevOps,Platform Engineer",
      required: true,
    });
    const locations = await promptText(rl, "Preferred Locations (comma-separated)", {
      defaultValue:
        profile.preferredLocations.value?.join(", ") ||
        existing.JOB_LOCATIONS ||
        "Bengaluru,Pune,Hyderabad,Delhi NCR,Remote",
      required: true,
    });
    const relExp = await promptText(rl, "Relevant Years of Experience", {
      defaultValue: String(profile.relevantExperienceYears.value ?? existing.EXPERIENCE_YEARS ?? "5"),
      required: true,
      validate: (v) => (/^\d+$/.test(v) && Number(v) <= 50 ? null : "Enter a valid number (0-50)."),
    });
    const notice = await promptText(rl, "Notice Period in days (0 = immediate joiner)", {
      defaultValue: String(profile.noticePeriodDays.value ?? existing.NOTICE_PERIOD_DAYS ?? "0"),
      required: false,
      validate: (v) => (/^\d+$/.test(v) && Number(v) <= 365 ? null : "Enter days (0-365)."),
    });
    const minScore = await promptText(rl, "Minimum ATS Match Score (0-100, recommended > 25)", {
      defaultValue: String(profile.automation.minMatchScore || existing.MIN_MATCH_SCORE || "30"),
      required: true,
      validate: (v) => (/^\d+$/.test(v) && Number(v) <= 100 ? null : "Enter 0-100."),
    });
    const modeChoice = await promptText(
      rl,
      "Automation scope: [1] Full Job Application, [2] Resume & Profile Update Only (no job applications)",
      {
        defaultValue: profile.automation.profileOnlyMode ? "2" : "1",
        required: true,
        validate: (v) => (/^[12]$/.test(v) ? null : "Enter 1 or 2."),
      },
    );
    const authFull = await promptText(rl, "Authorize scheduled daily automation? (yes/no)", {
      defaultValue: profile.automation.authorizedFullAuto ? "yes" : "no",
      required: true,
      validate: (v) => (/^(y|yes|n|no)$/i.test(v) ? null : "Enter yes or no."),
    });

    profile.targetRoles = makeField(
      keywords.split(",").map((s) => s.trim()).filter(Boolean),
      "CONFIRMED",
      1,
    );
    profile.preferredLocations = makeField(
      locations.split(",").map((s) => s.trim()).filter(Boolean),
      "CONFIRMED",
      1,
    );
    profile.relevantExperienceYears = makeField(Number(relExp), "CONFIRMED", 1);
    if (notice !== "") {
      profile.noticePeriodDays = makeField(Number(notice), "CONFIRMED", 1);
    }
    profile.automation.minMatchScore = Number(minScore);
    profile.automation.profileOnlyMode = modeChoice === "2";
    profile.automation.authorizedFullAuto = /^y/i.test(authFull);

    await promptScheduleConfig(rl, profile);
    await profileManager.save(profile);

    heading("4. Browser & Schedule Activation");
    const browserStatus = getBrowserStatus();
    if (!browserStatus.installed) {
      const inst = await promptText(rl, "Playwright Chromium missing. Install now? (yes/no)", {
        defaultValue: "yes",
        required: true,
      });
      if (/^y/i.test(inst)) {
        installBrowser(projectDir);
      }
    } else {
      ok(`Chromium ready: ${browserStatus.executablePath}`);
    }

    await removePauseFlag(paths.state);
    const schedMsg = await enableSchedule(projectDir, paths.state, {
      kind: profile.automation.scheduleKind,
      times: profile.automation.scheduleTimes,
      daysOfWeek: profile.automation.scheduleDaysOfWeek,
      timezone: profile.automation.timezone,
    });
    ok(schedMsg);

    console.log("\nSetup complete!");
    console.log(`  Resume folder : ${resumeDir}`);
    console.log("  Verify setup  : carauto verify");
    console.log("  Run Semi mode : carauto run semi");
    console.log("  Run Full mode : carauto run full\n");
  } finally {
    rl.close();
  }
}

async function cmdSched(sub?: string): Promise<void> {
  const paths = await ensureAppPaths(getAppPaths());
  const pm = new ProfileManager(paths.profile);
  const profile = await pm.load();

  if (sub === "disable" || sub === "off") {
    const msg = await disableSchedule();
    ok(msg);
    return;
  }

  if (sub === "enable" || sub === "on") {
    await removePauseFlag(paths.state);
    const msg = await enableSchedule(process.cwd(), paths.state, {
      kind: profile.automation.scheduleKind,
      times: profile.automation.scheduleTimes,
      daysOfWeek: profile.automation.scheduleDaysOfWeek,
      timezone: profile.automation.timezone,
    });
    ok(msg);
    return;
  }

  if (sub === "set") {
    const rl = readline.createInterface({ input, output });
    try {
      await promptScheduleConfig(rl, profile);
      await pm.save(profile);
      await removePauseFlag(paths.state);
      const msg = await enableSchedule(process.cwd(), paths.state, {
        kind: profile.automation.scheduleKind,
        times: profile.automation.scheduleTimes,
        daysOfWeek: profile.automation.scheduleDaysOfWeek,
        timezone: profile.automation.timezone,
      });
      ok(msg);
    } finally {
      rl.close();
    }
    return;
  }

  heading("carauto Schedule");
  console.log(`Active   : ${isScheduleActive() ? "YES" : "NO"}`);
  console.log(`Mode     : ${profile.automation.scheduleKind}`);
  console.log(`Times    : ${profile.automation.scheduleTimes.join(", ") || "(startup/manual)"}`);
  console.log(`Timezone : ${profile.automation.timezone}`);
  console.log("\nCommands: carauto sched [status|set|enable|disable]");
}

async function cmdProfile(sub?: string): Promise<void> {
  const paths = await ensureAppPaths(getAppPaths());
  const pm = new ProfileManager(paths.profile);
  const profile = await pm.load();

  if (sub === "edit") {
    const rl = readline.createInterface({ input, output });
    try {
      const ctc = await promptText(rl, "Current CTC", {
        defaultValue: profile.currentCtc.value ?? "",
      });
      const ectc = await promptText(rl, "Expected CTC", {
        defaultValue: profile.expectedCtc.value ?? "",
      });
      const loc = await promptText(rl, "Current Location", {
        defaultValue: profile.currentLocation.value ?? "",
      });
      const notice = await promptText(rl, "Notice Period (days)", {
        defaultValue:
          profile.noticePeriodDays.value !== null
            ? String(profile.noticePeriodDays.value)
            : "",
      });

      if (ctc) profile.currentCtc = makeField(ctc, "CONFIRMED", 1);
      if (ectc) profile.expectedCtc = makeField(ectc, "CONFIRMED", 1);
      if (loc) profile.currentLocation = makeField(loc, "CONFIRMED", 1);
      if (notice !== "" && /^\d+$/.test(notice)) {
        profile.noticePeriodDays = makeField(Number(notice), "CONFIRMED", 1);
      }

      await pm.save(profile);
      ok("Candidate profile updated.");
    } finally {
      rl.close();
    }
    return;
  }

  if (sub === "defaults") {
    const rl = readline.createInterface({ input, output });
    try {
      heading("Smart Screening Defaults (used when resume/portal has no answer)");
      const d = profile.screeningDefaults;
      const yn = (b: boolean) => (b ? "yes" : "no");
      const validYn = (v: string) =>
        /^(y|yes|n|no)$/i.test(v) ? null : "Enter yes or no.";

      const wfo = await promptText(rl, "Willing for WFO / Onsite / Hybrid? (yes/no)", {
        defaultValue: yn(d.willingForWfoOnsite),
        required: true,
        validate: validYn,
      });
      const shifts = await promptText(rl, "Willing for 24x7 / Rotational / Night shifts? (yes/no)", {
        defaultValue: yn(d.willingForShifts),
        required: true,
        validate: validYn,
      });
      const reloc = await promptText(rl, "Willing to relocate to preferred locations? (yes/no)", {
        defaultValue: yn(d.willingForRelocation),
        required: true,
        validate: validYn,
      });
      const auth = await promptText(rl, "Legally authorized to work (no visa sponsorship needed)? (yes/no)", {
        defaultValue: yn(d.workAuthorized),
        required: true,
        validate: validYn,
      });
      const bgv = await promptText(rl, "Consent to background / drug verification? (yes/no)", {
        defaultValue: yn(d.backgroundCheckConsent),
        required: true,
        validate: validYn,
      });

      profile.screeningDefaults = {
        ...d,
        willingForWfoOnsite: /^y/i.test(wfo),
        willingForShifts: /^y/i.test(shifts),
        willingForRelocation: /^y/i.test(reloc),
        workAuthorized: /^y/i.test(auth),
        backgroundCheckConsent: /^y/i.test(bgv),
      };
      await pm.save(profile);
      ok("Smart screening defaults saved.");
    } finally {
      rl.close();
    }
    return;
  }

  if (sub === "remote") {
    const rl = readline.createInterface({ input, output });
    try {
      heading("International Remote Job Preferences (LinkedIn f_WT=2)");
      const remoteOnly = await promptText(rl, "Enable LinkedIn Remote-Only filter (f_WT=2)? (yes/no)", {
        defaultValue: profile.automation.linkedinRemoteOnly ? "yes" : "no",
        required: true,
        validate: (v) => (/^(y|yes|n|no)$/i.test(v) ? null : "Enter yes or no."),
      });
      const locs = await promptText(
        rl,
        "Target countries (comma-separated)",
        {
          defaultValue:
            profile.automation.linkedinLocations?.join(", ") ||
            "India, United States, United Kingdom, Germany, Netherlands, Ireland, Singapore, United Arab Emirates, Canada, Australia",
          required: true,
        },
      );
      const hourly = await promptText(rl, "Expected Hourly Rate (USD, optional)", {
        defaultValue: profile.expectedHourlyRate?.value ?? "$20-30/hr",
        required: false,
      });

      profile.automation.linkedinRemoteOnly = /^y/i.test(remoteOnly);
      profile.automation.linkedinLocations = locs
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (hourly) {
        profile.expectedHourlyRate = makeField(hourly, "CONFIRMED", 1);
      }
      await pm.save(profile);
      ok("International remote job preferences saved.");
    } finally {
      rl.close();
    }
    return;
  }

  if (sub === "answer") {
    const pending = await loadUnansweredQuestions(paths.state);
    if (pending.length === 0) {
      ok("No unanswered screening questions pending!");
      return;
    }
    const rl = readline.createInterface({ input, output });
    try {
      heading(`Answer Unanswered Questions (${pending.length} pending)`);
      for (const item of pending) {
        console.log(`\n  [${item.platform}] ${item.jobTitle} @ ${item.company}`);
        console.log(`  Question: ${item.question}`);
        if (item.options.length > 0) {
          console.log(`  Options : ${item.options.join(" | ")}`);
        }
        const ans = await promptText(rl, "Your answer (Enter to skip)", {
          required: false,
        });
        if (!ans) continue;
        profile.rememberedAnswers[item.questionKey] = {
          questionKey: item.questionKey,
          questionSample: item.question,
          answer: ans,
          scope: "global",
          provenance: "CONFIRMED",
          updatedAt: new Date().toISOString(),
        };
        await removeUnansweredQuestion(paths.state, item.questionKey);
        ok(`Saved answer for future Naukri & LinkedIn applications.`);
      }
      await pm.save(profile);
    } finally {
      rl.close();
    }
    return;
  }

  heading(sub === "audit" ? "Candidate Profile Provenance Audit" : "Candidate Profile");
  for (const row of pm.audit(profile)) {
    console.log(`  ${row.field.padEnd(28)} : ${row.value}  [${row.provenance}]`);
  }
}

async function cmdResumes(sub?: string, arg?: string): Promise<void> {
  if (sub === "refresh") {
    await executeAutomationRun({ mode: "full", refreshResumeOnly: true });
    return;
  }

  const { dir, pdfs } = await listResumesForCli();

  if (sub === "add") {
    if (!arg) {
      fail("Usage: carauto resumes add <path-to-resume.pdf>");
      process.exitCode = 1;
      return;
    }
    const src = normalizeUserPath(arg);
    if (!existsSync(src) || !/\.pdf$/i.test(src)) {
      fail(`Valid PDF not found at: ${src}`);
      process.exitCode = 1;
      return;
    }
    const dest = path.join(dir, path.basename(src));
    await copyFile(src, dest);
    ok(`Copied resume into ${dest}`);
    return;
  }
  if (sub === "list" || !sub) {
    heading(`Resumes in ${dir}`);
    if (pdfs.length === 0) {
      warn(`No valid PDFs found in ${dir}`);
      return;
    }
    pdfs.forEach((p, idx) => console.log(`  [${idx + 1}] ${p.name} (${p.sizeKb} KiB)`));
    return;
  }

  if (sub === "select") {
    if (pdfs.length === 0) {
      fail(`No valid PDFs found in ${dir}`);
      process.exitCode = 1;
      return;
    }
    const rl = readline.createInterface({ input, output });
    try {
      pdfs.forEach((p, idx) => console.log(`  [${idx + 1}] ${p.name} (${p.sizeKb} KiB)`));
      const choice = await promptText(rl, `Select active resume [1-${pdfs.length}]`, {
        defaultValue: "1",
        required: true,
      });
      const idx = Math.max(0, Math.min(pdfs.length - 1, (Number(choice) || 1) - 1));
      const paths = await ensureAppPaths(getAppPaths());
      const pm = new ProfileManager(paths.profile);
      const profile = await pm.load();
      profile.selectedResumePath = makeField(pdfs[idx].fullPath, "CONFIRMED", 1);
      await pm.save(profile);
      ok(`Selected active resume: ${pdfs[idx].name}`);
    } finally {
      rl.close();
    }
    return;
  }

  const resolved = await resolveAndValidateResume(dir, 300, "DevOps");
  const parsed = await parseResumePdf(resolved.resumePath, "DevOps");
  ok(`Resume ready: ${resolved.filename} (${resolved.sizeKb} KiB)`);
  console.log(`  Folder    : ${dir}`);
  console.log(`  Candidate : ${parsed.firstName} ${parsed.lastName}`);
  console.log(`  Role      : ${parsed.targetRole}`);
  console.log(`  Skills    : ${parsed.skills.slice(0, 12).join(", ")}`);
}

async function cmdStatus(): Promise<void> {
  const paths = await ensureAppPaths(getAppPaths());
  await migrateFromV2IfNeeded(paths);
  const config = loadConfig();
  const stateDir = paths.state;
  const today = getLocalDateString();
  const paused = await isAutomationPaused(stateDir);
  const scheduled = isScheduleActive();
  const resumeDone = await hasDailyMarker(stateDir, "resume", today);
  const applyAm = await hasSlotMarker(stateDir, "apply", today, "am");
  const applyPm = await hasSlotMarker(stateDir, "apply", today, "pm");
  const liAm = await hasSlotMarker(stateDir, "linkedin", today, "am");
  const liPm = await hasSlotMarker(stateDir, "linkedin", today, "pm");

  const store = await loadAppliedJobs(stateDir);
  const allJobs = Object.values(store.jobs);
  const appliedToday = countAppliedToday(store, today);
  const appliedTotal = allJobs.filter((j) => j.status === "applied").length;

  const { dir, pdfs } = await listResumesForCli();
  const creds = new CredentialManager(paths.config);
  const reportEmail = (await creds.getSecret("REPORT_EMAIL")) || config.reportEmail;

  heading(`carauto status (${today} | ${process.platform})`);
  console.log(`Data Root      : ${paths.root}`);
  console.log(`Resume Folder  : ${dir}`);
  console.log(`State          : ${paused ? "PAUSED" : "ACTIVE"}`);
  console.log(`Scheduler      : ${scheduled ? "ACTIVE" : "NOT SCHEDULED"}`);
  console.log(`Resume Today   : ${resumeDone ? "DONE" : "PENDING"}`);
  console.log(`Naukri Slots   : AM=${applyAm ? "DONE" : "PENDING"} | PM=${applyPm ? "DONE" : "PENDING"}`);
  console.log(`LinkedIn Slots : AM=${liAm ? "DONE" : "PENDING"} | PM=${liPm ? "DONE" : "PENDING"}`);
  console.log(`Resume PDF     : ${pdfs[0]?.name ?? "NONE FOUND"}`);
  console.log(`Report Email   : ${reportEmail || "Not configured"}`);
  console.log(`Applied Today  : ${appliedToday}`);
  console.log(`Applied Total  : ${appliedTotal} (tracked records: ${allJobs.length})`);
}

async function cmdDoctor(): Promise<void> {
  heading(`carauto doctor (v${VERSION} | ${process.platform}/${process.arch})`);
  const paths = await ensureAppPaths(getAppPaths());
  await migrateFromV2IfNeeded(paths);
  let issues = 0;

  ok(`Node.js: ${process.version}`);
  ok(`AppData Root: ${paths.root}`);

  const browser = getBrowserStatus();
  if (browser.installed) {
    ok(`Chromium: ${browser.executablePath}`);
  } else {
    issues++;
    fail(`Chromium missing at ${browser.executablePath} — run 'carauto setup'`);
  }

  const creds = new CredentialManager(paths.config);
  const user = (await creds.getSecret("NAUKRI_USERNAME")) || process.env.NAUKRI_USERNAME;
  const pass = (await creds.getSecret("NAUKRI_PASSWORD")) || process.env.NAUKRI_PASSWORD;
  if (user && pass) {
    ok(`Credentials: ${maskCompletely(user)} / ${maskCompletely(pass)}`);
  } else if (process.argv.includes("--ci")) {
    warn("Credentials: skipped in --ci mode");
  } else {
    issues++;
    fail("Credentials missing — run 'carauto setup'");
  }

  const { dir, pdfs } = await listResumesForCli();
  if (pdfs.length === 1) {
    ok(`Resume PDF: ${path.join(dir, pdfs[0].name)} (${pdfs[0].sizeKb} KiB)`);
  } else if (pdfs.length > 1) {
    warn(
      `Multiple PDFs in ${dir}: ${pdfs.map((p) => p.name).join(", ")} (run 'carauto resumes select')`,
    );
  } else if (process.argv.includes("--ci")) {
    warn(`Resume PDF: none in ${dir} (expected in --ci mode)`);
  } else {
    issues++;
    fail(`No valid PDF found in ${dir}`);
  }

  if (isScheduleActive()) {
    ok("OS Scheduler: ACTIVE");
  } else {
    warn("OS Scheduler: not scheduled (run 'carauto sched enable')");
  }

  if (issues > 0) process.exitCode = 1;
}

async function cmdReport(): Promise<void> {
  const paths = await ensureAppPaths(getAppPaths());
  await migrateFromV2IfNeeded(paths);
  const today = getLocalDateString();
  const config = loadConfig();
  config.stateDir = paths.state;
  const creds = new CredentialManager(paths.config);
  config.reportEmail = (await creds.getSecret("REPORT_EMAIL")) || config.reportEmail;
  config.resendApiKey = (await creds.getSecret("RESEND_API_KEY")) || config.resendApiKey;

  const appliedToday = await getAppliedJobsForDate(paths.state, today);
  const allJobsToday = await getAllJobsForDate(paths.state, today);
  const { pdfs } = await listResumesForCli();
  const profile = pdfs[0]
    ? await parseResumePdf(pdfs[0].fullPath, "DevOps")
    : {
        rawText: "",
        firstName: "",
        lastName: "",
        targetRole: "DevOps",
        skills: [],
        roleTerms: [],
      };
  const marketInsights = await buildMarketInsights(paths.state, profile, today);
  await sendRunReport(config, {
    date: today,
    slot: "pm",
    resumeFilename: pdfs[0]?.name ?? "N/A",
    resumeStatus: "Reported via CLI",
    naukriAppliedThisRun: 0,
    linkedinAppliedThisRun: 0,
    appliedToday,
    allJobsToday,
    marketInsights,
    errors: [],
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    printWelcomeBanner(VERSION);
    printHelp();
    return;
  }
  if (cmd === "--version" || cmd === "-v") {
    console.log(`carauto v${VERSION}`);
    return;
  }
  if (cmd === "about" || cmd === "--about") {
    printAbout(VERSION);
    return;
  }

  if (cmd === "setup") return cmdSetup();
  if (cmd === "sched") return cmdSched(args[1]);
  if (cmd === "status") return cmdStatus();
  if (cmd === "doctor" || cmd === "verify") {
    if (args.includes("--install-browser") && !getBrowserStatus().installed) {
      installBrowser(process.cwd());
    }
    return cmdDoctor();
  }
  if (cmd === "profile") return cmdProfile(args[1]);
  if (cmd === "resumes" || cmd === "resume") {
    if (
      !args[1] ||
      args[1] === "list" ||
      args[1] === "add" ||
      args[1] === "select" ||
      args[1] === "validate" ||
      args[1] === "status" ||
      args[1] === "refresh"
    ) {
      return cmdResumes(args[1], args[2]);
    }
    const paths = await ensureAppPaths(getAppPaths());
    await removePauseFlag(paths.state);
    const msg = await enableSchedule(process.cwd(), paths.state);
    ok(`carauto ENABLED: ${msg}`);
    return;
  }
  if (cmd === "pause" || cmd === "stop") {
    const paths = await ensureAppPaths(getAppPaths());
    await ensureStateDir(paths.state);
    await writeFile(
      path.join(paths.state, "PAUSED"),
      `Stopped at ${new Date().toISOString()}\n`,
      "utf8",
    );
    const msg = await disableSchedule();
    ok(`carauto ${cmd === "pause" ? "PAUSED" : "STOPPED"}: ${msg}`);
    return;
  }
  if (cmd === "linkedin-login") {
    const paths = await ensureAppPaths(getAppPaths());
    await loginLinkedInInteractive(paths.state);
    return;
  }
  if (cmd === "now") {
    return executeAutomationRun({
      mode: "full",
      dryRun: args.includes("--dry-run"),
      sendReport: true,
      force: true,
    });
  }
  if (cmd === "run") {
    let modeVal: string | undefined =
      args[1] === "semi" || args[1] === "full" || args[1] === "profile-only"
        ? args[1]
        : undefined;
    if (!modeVal && args.includes("--mode")) {
      modeVal = args[args.indexOf("--mode") + 1];
    }
    if (!modeVal) {
      const rl = readline.createInterface({ input, output });
      try {
        const ans = (
          await rl.question(
            "Select mode ([1] Semi-Automation, [2] Full-Automation, [3] Resume & Profile Only, default 1): ",
          )
        ).trim();
        modeVal = ans === "2" ? "full" : ans === "3" ? "profile-only" : "semi";
      } finally {
        rl.close();
      }
    }
    const profileOnly = modeVal === "profile-only" || args.includes("--profile-only");
    const mode = modeVal === "semi" ? "semi" : "full";
    return executeAutomationRun({
      mode,
      profileOnly,
      dryRun: args.includes("--dry-run"),
      sendReport: args.includes("--send-report"),
    });
  }
  if (cmd === "jobs") {
    return executeAutomationRun({ mode: "full", dryRun: true });
  }
  if (cmd === "report") {
    return cmdReport();
  }
  if (cmd === "apps" || cmd === "applications") {
    if (args[1] === "report") return cmdReport();
    const paths = await ensureAppPaths(getAppPaths());
    await migrateFromV2IfNeeded(paths);
    const store = await loadAppliedJobs(paths.state);
    const records = Object.values(store.jobs).slice(-20);
    heading(`Tracked Applications (showing latest ${records.length})`);
    for (const r of records) {
      console.log(`  [${r.date}] [${r.status}] ${r.title} @ ${r.company} (${r.score}/100)`);
    }
    return;
  }
  if (cmd === "update") {
    const paths = await ensureAppPaths(getAppPaths());
    const res = await selfUpdateFromRelease(VERSION, paths.state);
    ok(res.message);
    return;
  }

  fail(`Unknown command: ${cmd}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
