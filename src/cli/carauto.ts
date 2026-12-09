#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { loadConfig } from "../config.js";
import { executeAutomationRun, listResumesForCli } from "../modes/runner.js";
import { ProfileManager } from "../profile/profile-manager.js";
import { makeField } from "../profile/profile-schema.js";
import { parseResumePdf } from "../resume-parser.js";
import { resolveAndValidateResume } from "../resume.js";
import { getBrowserStatus, installBrowser } from "../runtime/browser-manager.js";
import { selfUpdateFromRelease } from "../runtime/self-update.js";
import {
  disableSchedule,
  enableSchedule,
  isScheduleActive,
  removePauseFlag,
} from "../scheduler.js";
import { CredentialManager, maskSecret } from "../security/credential-manager.js";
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
import { sendRunReport } from "../mailer.js";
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

const VERSION = "3.0.0";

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

async function cmdSetup(): Promise<void> {
  printWelcomeBanner(VERSION);
  const paths = await ensureAppPaths(getAppPaths());
  const migration = await migrateFromV2IfNeeded(paths);
  if (migration.migrated && migration.itemsCopied.length > 0) {
    ok(`Migrated v2.0 data into ${paths.root} (${migration.itemsCopied.join(", ")})`);
  }

  const projectDir = process.cwd();
  const envPath = path.join(projectDir, ".env");
  const existing = parseEnvFile(await readFile(envPath, "utf8").catch(() => ""));

  const creds = new CredentialManager(paths.config);
  const profileManager = new ProfileManager(paths.profile);
  const profile = await profileManager.load();

  const rl = readline.createInterface({ input, output });
  try {
    const ask = async (label: string, current = "", mask = false): Promise<string> => {
      const hint = mask && current ? "********" : current;
      const promptText = hint ? `${label} [${hint}]: ` : `${label}: `;
      const ans = (await rl.question(promptText)).trim();
      return ans || current;
    };

    heading("1. Credentials (stored in OS Keychain / encrypted store)");
    const username = await ask(
      "Naukri Email / Username",
      (await creds.getSecret("NAUKRI_USERNAME")) || existing.NAUKRI_USERNAME || "",
    );
    const password = await ask(
      "Naukri Password",
      (await creds.getSecret("NAUKRI_PASSWORD")) || existing.NAUKRI_PASSWORD || "",
      true,
    );

    if (username) await creds.setSecret("NAUKRI_USERNAME", username);
    if (password) await creds.setSecret("NAUKRI_PASSWORD", password);

    const reportEmail = await ask(
      "Report Email (for daily digest)",
      (await creds.getSecret("REPORT_EMAIL")) || existing.REPORT_EMAIL || "",
    );
    const resendKey = reportEmail
      ? await ask(
          "Resend API Key (free at resend.com — leave blank to skip/use SMTP)",
          (await creds.getSecret("RESEND_API_KEY")) || existing.RESEND_API_KEY || "",
          true,
        )
      : "";

    if (reportEmail) await creds.setSecret("REPORT_EMAIL", reportEmail);
    if (resendKey) await creds.setSecret("RESEND_API_KEY", resendKey);

    heading("2. Profile & Preferences");
    const keywords = await ask(
      "Target Roles / Keywords (comma-separated)",
      profile.targetRoles.value?.join(", ") ||
        existing.JOB_KEYWORDS ||
        "DevSecOps,DevOps,Cloud Engineer,Azure DevOps,Platform Engineer",
    );
    const locations = await ask(
      "Preferred Locations (comma-separated)",
      profile.preferredLocations.value?.join(", ") ||
        existing.JOB_LOCATIONS ||
        "Bengaluru,Pune,Hyderabad,Delhi NCR,Remote",
    );
    const relExp = await ask(
      "Relevant Years of Experience",
      String(profile.relevantExperienceYears.value ?? existing.EXPERIENCE_YEARS ?? "5"),
    );
    const notice = await ask(
      "Notice Period in days (0 = immediate joiner)",
      String(profile.noticePeriodDays.value ?? existing.NOTICE_PERIOD_DAYS ?? "0"),
    );
    const minScore = await ask(
      "Minimum ATS Match Score (0-100, recommended > 25)",
      String(profile.automation.minMatchScore || existing.MIN_MATCH_SCORE || "30"),
    );
    const authFull = await ask(
      "Authorize Full-Automation submissions? (yes/no)",
      profile.automation.authorizedFullAuto ? "yes" : "no",
    );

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
    profile.relevantExperienceYears = makeField(Number(relExp) || 5, "CONFIRMED", 1);
    profile.noticePeriodDays = makeField(Number(notice) || 0, "CONFIRMED", 1);
    profile.automation.minMatchScore = Number(minScore) || 30;
    profile.automation.authorizedFullAuto = /^y/i.test(authFull);
    await profileManager.save(profile);

    heading("3. Browser & Scheduler");
    const browserStatus = getBrowserStatus();
    if (!browserStatus.installed) {
      const inst = await ask("Playwright Chromium missing. Install now? (yes/no)", "yes");
      if (/^y/i.test(inst)) {
        installBrowser(projectDir);
      }
    } else {
      ok(`Chromium already installed: ${browserStatus.executablePath}`);
    }

    const enableSched = await ask(
      "Enable automatic schedule (on restart/login + 09:00 & 21:00)? (yes/no)",
      "yes",
    );
    if (/^y/i.test(enableSched)) {
      await removePauseFlag(paths.state);
      const msg = await enableSchedule(projectDir, paths.state);
      ok(msg);
    }

    console.log("\nSetup complete! Next:");
    console.log(`  1. Put your resume PDF in: ${paths.resume} (or ./resume/)`);
    console.log("  2. Verify readiness: carauto verify");
    console.log("  3. Run interactively: carauto run --mode semi\n");
  } finally {
    rl.close();
  }
}

async function cmdProfile(sub?: string): Promise<void> {
  const paths = await ensureAppPaths(getAppPaths());
  const pm = new ProfileManager(paths.profile);
  const profile = await pm.load();

  if (sub === "edit") {
    const rl = readline.createInterface({ input, output });
    try {
      const ctc = (
        await rl.question(`Current CTC [${profile.currentCtc.value ?? ""}]: `)
      ).trim();
      const ectc = (
        await rl.question(`Expected CTC [${profile.expectedCtc.value ?? ""}]: `)
      ).trim();
      const loc = (
        await rl.question(`Current Location [${profile.currentLocation.value ?? ""}]: `)
      ).trim();
      const notice = (
        await rl.question(
          `Notice Period days [${profile.noticePeriodDays.value ?? ""}]: `,
        )
      ).trim();

      if (ctc) profile.currentCtc = makeField(ctc, "CONFIRMED", 1);
      if (ectc) profile.expectedCtc = makeField(ectc, "CONFIRMED", 1);
      if (loc) profile.currentLocation = makeField(loc, "CONFIRMED", 1);
      if (notice !== "") profile.noticePeriodDays = makeField(Number(notice), "CONFIRMED", 1);

      await pm.save(profile);
      ok("Candidate profile updated.");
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

async function cmdResume(sub?: string): Promise<void> {
  if (sub === "refresh") {
    await executeAutomationRun({ mode: "full", refreshResumeOnly: true });
    return;
  }

  const { dir, pdfs } = await listResumesForCli();
  if (sub === "list") {
    heading(`Resumes in ${dir}`);
    if (pdfs.length === 0) {
      warn("No valid PDFs found.");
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
      const choice = (await rl.question(`Select active resume [1-${pdfs.length}]: `)).trim();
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

  // validate / status
  const resolved = await resolveAndValidateResume(dir, 300, "DevOps");
  const parsed = await parseResumePdf(resolved.resumePath, "DevOps");
  ok(`Resume ready: ${resolved.filename} (${resolved.sizeKb} KiB)`);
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

  const { pdfs } = await listResumesForCli();
  const creds = new CredentialManager(paths.config);
  const reportEmail = (await creds.getSecret("REPORT_EMAIL")) || config.reportEmail;

  heading(`CARAuto Status (${today} | ${process.platform})`);
  console.log(`Data Root      : ${paths.root}`);
  console.log(`State          : ${paused ? "PAUSED" : "ACTIVE"}`);
  console.log(`Scheduler      : ${scheduled ? "ACTIVE (OnLogon + 09:00 & 21:00)" : "NOT SCHEDULED"}`);
  console.log(`Resume Today   : ${resumeDone ? "DONE" : "PENDING"}`);
  console.log(`Naukri Slots   : AM=${applyAm ? "DONE" : "PENDING"} | PM=${applyPm ? "DONE" : "PENDING"}`);
  console.log(`LinkedIn Slots : AM=${liAm ? "DONE" : "PENDING"} | PM=${liPm ? "DONE" : "PENDING"}`);
  console.log(`Resume PDF     : ${pdfs[0]?.name ?? "NONE FOUND"}`);
  console.log(`Report Email   : ${reportEmail || "Not configured"}`);
  console.log(`Applied Today  : ${appliedToday}`);
  console.log(`Applied Total  : ${appliedTotal} (tracked records: ${allJobs.length})`);
}

async function cmdDoctor(): Promise<void> {
  heading(`CARAuto Doctor (v${VERSION} | ${process.platform}/${process.arch})`);
  const paths = await ensureAppPaths(getAppPaths());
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
    ok(`Credentials: ${maskSecret(user)} / ${maskSecret(pass)}`);
  } else if (process.argv.includes("--ci")) {
    warn("Credentials: skipped in --ci mode");
  } else {
    issues++;
    fail("Credentials missing — run 'carauto setup'");
  }

  const { dir, pdfs } = await listResumesForCli();
  if (pdfs.length === 1) {
    ok(`Resume PDF: ${pdfs[0].name} (${pdfs[0].sizeKb} KiB)`);
  } else if (pdfs.length > 1) {
    warn(`Multiple PDFs in ${dir}: ${pdfs.map((p) => p.name).join(", ")} (run 'carauto resume select')`);
  } else if (process.argv.includes("--ci")) {
    warn("Resume PDF: none in --ci mode");
  } else {
    issues++;
    fail(`No valid PDF found in ${dir}`);
  }

  if (isScheduleActive()) {
    ok("OS Scheduler: ACTIVE");
  } else {
    warn("OS Scheduler: not scheduled (run 'carauto resume')");
  }

  if (issues > 0) process.exitCode = 1;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printWelcomeBanner(VERSION);
    printHelp();
    return;
  }
  if (cmd === "--version" || cmd === "-v") {
    console.log(`carauto v${VERSION}`);
    return;
  }
  if (cmd === "--about") {
    printAbout(VERSION);
    return;
  }

  if (cmd === "setup") return cmdSetup();
  if (cmd === "status") return cmdStatus();
  if (cmd === "doctor" || cmd === "verify") {
    if (args.includes("--install-browser") && !getBrowserStatus().installed) {
      installBrowser(process.cwd());
    }
    return cmdDoctor();
  }
  if (cmd === "profile") return cmdProfile(args[1]);
  if (cmd === "resume") {
    if (args[1] === "list" || args[1] === "select" || args[1] === "validate" || args[1] === "status" || args[1] === "refresh") {
      return cmdResume(args[1]);
    }
    const paths = await ensureAppPaths(getAppPaths());
    await removePauseFlag(paths.state);
    const msg = await enableSchedule(process.cwd(), paths.state);
    ok(`CARAuto ENABLED: ${msg}`);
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
    ok(`CARAuto ${cmd === "pause" ? "PAUSED" : "STOPPED"}: ${msg}`);
    return;
  }
  if (cmd === "run") {
    const modeIdx = args.indexOf("--mode");
    const modeVal = modeIdx >= 0 ? args[modeIdx + 1] : "full";
    const mode = modeVal === "semi" ? "semi" : "full";
    return executeAutomationRun({
      mode,
      dryRun: args.includes("--dry-run"),
      sendReport: args.includes("--send-report"),
    });
  }
  if (cmd === "jobs" && args[1] === "search") {
    return executeAutomationRun({ mode: "full", dryRun: true });
  }
  if (cmd === "applications") {
    const paths = await ensureAppPaths(getAppPaths());
    await migrateFromV2IfNeeded(paths);
    const today = getLocalDateString();
    if (args[1] === "report") {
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
        : { rawText: "", firstName: "", lastName: "", targetRole: "DevOps", skills: [], roleTerms: [] };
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
      return;
    }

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
    const msg = await selfUpdateFromRelease(VERSION, paths.state);
    ok(msg);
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
