import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { chromium } from "playwright";
import { loadConfig } from "./config.js";
import { resolveAndValidateResume } from "./resume.js";
import {
  disableSchedule,
  enableSchedule,
  isScheduleActive,
  removePauseFlag,
} from "./scheduler.js";
import {
  countAppliedToday,
  ensureStateDir,
  getLocalDateString,
  hasDailyMarker,
  hasSlotMarker,
  isAutomationPaused,
  loadAppliedJobs,
} from "./state.js";

function installPlaywrightChromium(projectDir: string): void {
  const playwrightCli = path.join(projectDir, "node_modules", "playwright", "cli.js");
  if (existsSync(playwrightCli)) {
    execFileSync(process.execPath, [playwrightCli, "install", "chromium"], {
      stdio: "inherit",
    });
    return;
  }
  execFileSync("npx", ["playwright", "install", "chromium"], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();
    result[key] = val;
  }
  return result;
}

async function runSetup(): Promise<void> {
  const projectDir = process.cwd();
  const envPath = path.join(projectDir, ".env");
  const existingRaw = await readFile(envPath, "utf8").catch(() => "");
  const existing = parseEnvFile(existingRaw);

  const rl = readline.createInterface({ input, output });
  console.log("\n=== Naukri Career Automation Setup Wizard ===\n");
  console.log("Press Enter to keep the [current/default] value shown in brackets.\n");

  try {
    const ask = async (label: string, key: string, fallback = "", mask = false): Promise<string> => {
      const current = existing[key] ?? fallback;
      const hint = mask && current ? "********" : current;
      const promptText = hint ? `${label} [${hint}]: ` : `${label}: `;
      const answer = (await rl.question(promptText)).trim();
      return answer || current;
    };

    const username = await ask("Naukri Email / Username", "NAUKRI_USERNAME");
    const password = await ask("Naukri Password", "NAUKRI_PASSWORD", "", true);
    const reportEmail = await ask("Report Email (for twice-daily summary)", "REPORT_EMAIL");
    const resendApiKey = reportEmail
      ? await ask(
          "Resend API Key (recommended, free at resend.com — leave blank to use SMTP)",
          "RESEND_API_KEY",
          "",
          true,
        )
      : "";
    const smtpPass =
      reportEmail && !resendApiKey
        ? await ask(
            "SMTP / Gmail App Password (leave blank to skip email reports)",
            "SMTP_PASS",
            "",
            true,
          )
        : existing.SMTP_PASS ?? "";
    const smtpHost =
      reportEmail && !resendApiKey
        ? await ask("SMTP Host", "SMTP_HOST", "smtp.gmail.com")
        : existing.SMTP_HOST ?? "smtp.gmail.com";
    const smtpPort =
      reportEmail && !resendApiKey
        ? await ask("SMTP Port", "SMTP_PORT", "465")
        : existing.SMTP_PORT ?? "465";
    const keywords = await ask(
      "Job Keywords (comma-separated)",
      "JOB_KEYWORDS",
      "DevSecOps,DevOps,Cloud Engineer,Azure DevOps,Platform Engineer,Freelance DevOps,Contract DevOps",
    );
    const locations = await ask(
      "Preferred Locations (comma-separated)",
      "JOB_LOCATIONS",
      "Gurugram,Delhi NCR,Noida,Remote,Bengaluru",
    );
    const experience = await ask("Relevant Years of Experience", "EXPERIENCE_YEARS", "5");
    const totalExperience = await ask(
      "Total Years of Experience",
      "TOTAL_EXPERIENCE_YEARS",
      experience,
    );
    const noticePeriod = await ask(
      "Notice Period in days (0 for immediate joiner)",
      "NOTICE_PERIOD_DAYS",
      "0",
    );
    const currentCtc = await ask(
      "Current CTC (e.g. 15 LPA — optional, used for screening forms)",
      "CURRENT_CTC",
    );
    const expectedCtc = await ask(
      "Expected CTC (e.g. 20 LPA — optional, used for screening forms)",
      "EXPECTED_CTC",
    );
    const currentLocation = await ask(
      "Current City / Location (optional, used for screening forms)",
      "CURRENT_LOCATION",
      locations.split(",")[0]?.trim() || "",
    );
    const highestQualification = await ask(
      "Highest Qualification (e.g. BCA, B.Tech, MCA — optional)",
      "HIGHEST_QUALIFICATION",
    );
    const willingToRelocate = await ask(
      "Willing to relocate? (true/false)",
      "WILLING_TO_RELOCATE",
      "true",
    );
    const holdingOffer = await ask(
      "Currently holding another offer? (true/false)",
      "HOLDING_OFFER",
      "false",
    );
    const minMatchScore = await ask(
      "Minimum ATS Match Score (0-100, recommended > 25)",
      "MIN_MATCH_SCORE",
      "30",
    );

    const envLines = [
      `NAUKRI_USERNAME=${username}`,
      `NAUKRI_PASSWORD=${password}`,
      `AUTOMATION_ENABLED=${existing.AUTOMATION_ENABLED ?? "true"}`,
      `RESUME_UPDATE_ENABLED=${existing.RESUME_UPDATE_ENABLED ?? "true"}`,
      `AUTO_APPLY_ENABLED=${existing.AUTO_APPLY_ENABLED ?? "true"}`,
      `LINKEDIN_ENABLED=${existing.LINKEDIN_ENABLED ?? "true"}`,
      `DRY_RUN=${existing.DRY_RUN ?? "false"}`,
      `HEADLESS=${existing.HEADLESS ?? "false"}`,
      `BROWSER_MINIMIZED=${existing.BROWSER_MINIMIZED ?? "true"}`,
      `MAX_RESUME_KB=${existing.MAX_RESUME_KB ?? "300"}`,
      `JOB_KEYWORDS=${keywords}`,
      `JOB_LOCATIONS=${locations}`,
      `EXPERIENCE_YEARS=${experience}`,
      `TOTAL_EXPERIENCE_YEARS=${totalExperience}`,
      `NOTICE_PERIOD_DAYS=${noticePeriod}`,
      `CURRENT_CTC=${currentCtc}`,
      `EXPECTED_CTC=${expectedCtc}`,
      `CURRENT_LOCATION=${currentLocation}`,
      `HIGHEST_QUALIFICATION=${highestQualification}`,
      `WILLING_TO_RELOCATE=${willingToRelocate}`,
      `HOLDING_OFFER=${holdingOffer}`,
      `JOB_FRESHNESS_DAYS=${existing.JOB_FRESHNESS_DAYS ?? "15"}`,
      `MAX_APPLIES_PER_DAY=${existing.MAX_APPLIES_PER_DAY ?? "10"}`,
      `MIN_MATCH_SCORE=${minMatchScore}`,
      `LINKEDIN_LOCATION=${existing.LINKEDIN_LOCATION ?? "India"}`,
      `LINKEDIN_MAX_APPLIES_PER_DAY=${existing.LINKEDIN_MAX_APPLIES_PER_DAY ?? "5"}`,
      `REPORT_EMAIL=${reportEmail}`,
      `RESEND_API_KEY=${resendApiKey}`,
      `RESEND_FROM=${existing.RESEND_FROM ?? "Naukri Career Automation <onboarding@resend.dev>"}`,
      `SMTP_HOST=${smtpHost}`,
      `SMTP_PORT=${smtpPort}`,
      `SMTP_USER=${existing.SMTP_USER || reportEmail}`,
      `SMTP_PASS=${smtpPass}`,
    ];

    await writeFile(envPath, `${envLines.join("\n")}\n`, { mode: 0o600 });
    console.log(`\nSaved configuration to ${envPath}`);

    const installChromium = (
      await rl.question("Install/verify Playwright Chromium browser now? [Y/n]: ")
    ).trim();
    if (!installChromium || /^y/i.test(installChromium)) {
      console.log("Installing Playwright Chromium...");
      installPlaywrightChromium(projectDir);
    }

    const config = loadConfig();
    await ensureStateDir(config.stateDir);
    await removePauseFlag(config.stateDir);
    const schedMsg = await enableSchedule(projectDir, config.stateDir);
    console.log(`\n${schedMsg}`);

    console.log("\nNext steps:");
    console.log("1. Put ONLY your single resume PDF inside 'resume/' (any extra/older PDFs are auto-deleted).");
    console.log("   It will be auto-renamed to FirstName_LastName_Role_YYYY-MM-DD.pdf on the first run.");
    console.log("2. (Optional, one-time) Run 'npm run linkedin:login' to save your LinkedIn session.");
    console.log("3. Run 'npm run dry-run' to test without submitting, or 'npm run status' anytime.\n");
  } finally {
    rl.close();
  }
}

async function runStop(): Promise<void> {
  const config = loadConfig();
  await ensureStateDir(config.stateDir);
  await writeFile(
    path.join(config.stateDir, "PAUSED"),
    `Stopped at ${new Date().toISOString()}\n`,
    "utf8",
  );
  const msg = await disableSchedule();
  console.log("Naukri Career Automation STOPPED.");
  console.log(`- Pause flag created in ${config.stateDir}`);
  console.log(`- ${msg}`);
  console.log("Run 'npm run resume-schedule' anytime to re-enable.");
}

async function runResumeSchedule(): Promise<void> {
  const config = loadConfig();
  await ensureStateDir(config.stateDir);
  await removePauseFlag(config.stateDir);
  const msg = await enableSchedule(process.cwd(), config.stateDir);
  console.log("Naukri Career Automation ENABLED.");
  console.log(`- ${msg}`);
  console.log("Check status anytime with: npm run status");
}

async function runStatus(): Promise<void> {
  const config = loadConfig();
  const today = getLocalDateString();
  const paused = await isAutomationPaused(config.stateDir);
  const scheduled = isScheduleActive();
  const resumeDone = await hasDailyMarker(config.stateDir, "resume", today);
  const applyAm = await hasSlotMarker(config.stateDir, "apply", today, "am");
  const applyPm = await hasSlotMarker(config.stateDir, "apply", today, "pm");
  const liAm = await hasSlotMarker(config.stateDir, "linkedin", today, "am");
  const liPm = await hasSlotMarker(config.stateDir, "linkedin", today, "pm");

  const store = await loadAppliedJobs(config.stateDir);
  const allJobs = Object.values(store.jobs);
  const appliedToday = countAppliedToday(store, today);
  const appliedTotal = allJobs.filter((j) => j.status === "applied").length;

  const pdfs = (await readdir(config.resumeDir).catch(() => [])).filter((f) =>
    /\.pdf$/i.test(f),
  );

  console.log(`=== Naukri Career Automation Status (${today} | ${process.platform}) ===`);
  console.log(`State          : ${paused ? "PAUSED" : "ACTIVE"}`);
  console.log(`Scheduler      : ${scheduled ? "ACTIVE (09:00 & 21:00)" : "NOT SCHEDULED"}`);
  console.log(`Resume Today   : ${resumeDone ? "DONE" : "PENDING"}`);
  console.log(`Naukri Slots   : AM=${applyAm ? "DONE" : "PENDING"} | PM=${applyPm ? "DONE" : "PENDING"}`);
  console.log(`LinkedIn Slots : AM=${liAm ? "DONE" : "PENDING"} | PM=${liPm ? "DONE" : "PENDING"}`);
  console.log(`Resume PDF     : ${pdfs[0] ?? "NONE FOUND in resume/"}`);
  console.log(`Report Email   : ${config.reportEmail || "Not configured"}`);
  console.log(`Applied Today  : ${appliedToday}`);
  console.log(`Applied Total  : ${appliedTotal} (tracked records: ${allJobs.length})`);
}

async function runVerify(): Promise<void> {
  const projectDir = process.cwd();
  const config = loadConfig();
  let failures = 0;

  const pass = (label: string, detail: string) =>
    console.log(`[PASS] ${label}: ${detail}`);
  const fail = (label: string, detail: string) => {
    failures++;
    console.error(`[FAIL] ${label}: ${detail}`);
  };
  const warn = (label: string, detail: string) =>
    console.log(`[WARN] ${label}: ${detail}`);

  pass("Node.js", `${process.version} (${process.platform})`);

  // 1. Check Playwright Chromium binary (auto-install if --install-browser is passed)
  const exePath = chromium.executablePath();
  if (existsSync(exePath)) {
    pass("Chromium", exePath);
  } else if (process.argv.includes("--install-browser")) {
    console.log("Chromium missing — installing via Playwright...");
    installPlaywrightChromium(projectDir);
    if (existsSync(chromium.executablePath())) {
      pass("Chromium", chromium.executablePath());
    } else {
      fail("Chromium", "Installation completed but executable was not found.");
    }
  } else {
    fail(
      "Chromium",
      `Not installed at ${exePath}. Run 'npm run setup' or 'npx playwright install chromium'.`,
    );
  }

  // 2. Check .env credentials
  const envPath = path.join(projectDir, ".env");
  if (existsSync(envPath) && config.username && config.password) {
    pass(".env", "Naukri credentials configured.");
  } else if (process.argv.includes("--ci")) {
    warn(".env", "Skipped in --ci mode (no credentials required).");
  } else {
    fail(".env", "Missing .env or NAUKRI_USERNAME/NAUKRI_PASSWORD. Run 'npm run setup'.");
  }

  // 3. Check resume PDF
  try {
    const resolved = await resolveAndValidateResume(
      config.resumeDir,
      config.maxResumeKb,
      config.jobKeywords[0] ?? "DevOps",
    );
    pass("Resume PDF", `${resolved.filename} (${resolved.sizeKb} KiB)`);
  } catch (err) {
    if (process.argv.includes("--ci")) {
      warn("Resume PDF", "No PDF in resume/ (expected in CI).");
    } else {
      fail("Resume PDF", err instanceof Error ? err.message : String(err));
    }
  }

  // 4. Check State dir & OS Scheduler
  await ensureStateDir(config.stateDir);
  pass("State Dir", config.stateDir);

  if (isScheduleActive()) {
    pass("OS Scheduler", "Active (runs on reboot/login and 09:00 / 21:00).");
  } else {
    warn("OS Scheduler", "Not currently scheduled. Run 'npm run resume-schedule' to enable.");
  }

  if (failures > 0) {
    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === "setup") return runSetup();
  if (command === "stop") return runStop();
  if (command === "resume") return runResumeSchedule();
  if (command === "status") return runStatus();
  if (command === "verify") return runVerify();
  console.error("Usage: tsx src/cli.ts <setup|stop|resume|status|verify>");
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
