import "dotenv/config";
import os from "node:os";
import path from "node:path";

export interface AppConfig {
  username: string;
  password: string;
  automationEnabled: boolean;
  resumeUpdateEnabled: boolean;
  autoApplyEnabled: boolean;
  linkedinEnabled: boolean;
  linkedinLocation: string;
  linkedinLocations: string[];
  linkedinRemoteOnly: boolean;
  linkedinEasyApplyOnly?: boolean;
  linkedinMaxAppliesPerDay: number;
  dryRun: boolean;
  headless: boolean;
  minimized: boolean;
  maxResumeKb: number;
  jobKeywords: string[];
  jobLocations: string[];
  experienceYears: number;
  totalExperienceYears: number;
  jobFreshnessDays: number;
  maxAppliesPerDay: number;
  minMatchScore: number;
  noticePeriodDays: number;
  currentCtc: string;
  expectedCtc: string;
  currentLocation: string;
  highestQualification: string;
  willingToRelocate: boolean;
  holdingOffer: boolean;
  resumeDir: string;
  artifactsDir: string;
  stateDir: string;
  reportEmail: string;
  resendApiKey: string;
  resendFrom: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
}

function parseBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === "") return defaultValue;
  return !/^(false|0|no|off)$/i.test(value.trim());
}

function parsePositiveInt(value: string | undefined, defaultValue: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : defaultValue;
}

function parseNonNegativeInt(value: string | undefined, defaultValue: number): number {
  if (value === undefined || value.trim() === "") return defaultValue;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : defaultValue;
}

function parseCsv(value: string | undefined, fallback: string[]): string[] {
  if (!value || !value.trim()) return fallback;
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function getDefaultStateDir(): string {
  if (process.platform === "win32") {
    const base =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "naukri-career-automation");
  }
  return path.join(os.homedir(), ".local", "state", "naukri-career-automation");
}

export function loadConfig(): AppConfig {
  const reportEmail = process.env.REPORT_EMAIL?.trim() ?? "";
  const cliDryRun = process.argv.includes("--dry-run");
  const cliVisible = process.argv.includes("--visible");
  return {
    username: process.env.NAUKRI_USERNAME?.trim() ?? "",
    password: process.env.NAUKRI_PASSWORD ?? "",
    automationEnabled: parseBool(process.env.AUTOMATION_ENABLED, true),
    resumeUpdateEnabled: parseBool(process.env.RESUME_UPDATE_ENABLED, true),
    autoApplyEnabled: parseBool(process.env.AUTO_APPLY_ENABLED, true),
    linkedinEnabled: parseBool(process.env.LINKEDIN_ENABLED, true),
    linkedinLocation: process.env.LINKEDIN_LOCATION?.trim() || "India",
    linkedinLocations: parseCsv(process.env.LINKEDIN_LOCATIONS, [
      process.env.LINKEDIN_LOCATION?.trim() || "India",
    ]),
    linkedinRemoteOnly: parseBool(process.env.LINKEDIN_REMOTE_ONLY, false),
    linkedinEasyApplyOnly: parseBool(process.env.LINKEDIN_EASY_APPLY_ONLY, false),
    linkedinMaxAppliesPerDay: Math.min(
      50,
      parsePositiveInt(process.env.LINKEDIN_MAX_APPLIES_PER_DAY, 25),
    ),
    dryRun: cliDryRun || parseBool(process.env.DRY_RUN, false),
    headless: cliVisible ? false : parseBool(process.env.HEADLESS, false),
    minimized: parseBool(process.env.BROWSER_MINIMIZED, true),
    maxResumeKb: parsePositiveInt(process.env.MAX_RESUME_KB, 300),
    jobKeywords: parseCsv(process.env.JOB_KEYWORDS, [
      "DevSecOps",
      "DevOps",
      "Cloud Engineer",
      "Azure DevOps",
      "Platform Engineer",
      "Freelance DevOps",
      "Contract DevOps",
    ]),
    jobLocations: parseCsv(process.env.JOB_LOCATIONS, [
      "Gurugram",
      "Delhi NCR",
      "Noida",
      "Remote",
      "Bengaluru",
    ]),
    experienceYears: parsePositiveInt(process.env.EXPERIENCE_YEARS, 5),
    totalExperienceYears: parsePositiveInt(
      process.env.TOTAL_EXPERIENCE_YEARS,
      parsePositiveInt(process.env.EXPERIENCE_YEARS, 5),
    ),
    jobFreshnessDays: parsePositiveInt(process.env.JOB_FRESHNESS_DAYS, 15),
    maxAppliesPerDay: parsePositiveInt(process.env.MAX_APPLIES_PER_DAY, 10),
    minMatchScore: parseNonNegativeInt(process.env.MIN_MATCH_SCORE, 30),
    noticePeriodDays: parseNonNegativeInt(process.env.NOTICE_PERIOD_DAYS, 0),
    currentCtc: process.env.CURRENT_CTC?.trim() ?? "",
    expectedCtc: process.env.EXPECTED_CTC?.trim() ?? "",
    currentLocation: process.env.CURRENT_LOCATION?.trim() ?? "",
    highestQualification: process.env.HIGHEST_QUALIFICATION?.trim() ?? "",
    willingToRelocate: parseBool(process.env.WILLING_TO_RELOCATE, true),
    holdingOffer: parseBool(process.env.HOLDING_OFFER, false),
    resumeDir: path.resolve("resume"),
    artifactsDir: path.resolve("artifacts"),
    stateDir: getDefaultStateDir(),
    reportEmail,
    resendApiKey: process.env.RESEND_API_KEY?.trim() ?? "",
    resendFrom:
      process.env.RESEND_FROM?.trim() ||
      "Naukri Career Automation <onboarding@resend.dev>",
    smtpHost: process.env.SMTP_HOST?.trim() || "smtp.gmail.com",
    smtpPort: parsePositiveInt(process.env.SMTP_PORT, 465),
    smtpUser: process.env.SMTP_USER?.trim() || reportEmail,
    smtpPass: process.env.SMTP_PASS ?? "",
  };
}
