import { access, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { atomicWriteFile, atomicWriteJson, readJsonSafe } from "./storage/atomic-writer.js";

export type JobOutcomeStatus =
  | "applied"
  | "verification_pending"
  | "dry_run_match"
  | "skipped_external"
  | "skipped_questionnaire"
  | "skipped_low_match"
  | "already_applied"
  | "blocked_security"
  | "failed";

export interface AppliedJobRecord {
  jobId: string;
  title: string;
  company: string;
  location: string;
  url: string;
  score: number;
  matchedSkills: string[];
  missingSkills?: string[];
  improvementTip?: string;
  status: JobOutcomeStatus;
  reason: string;
  unansweredQuestion?: string;
  availableOptions?: string[];
  timestamp: string;
  date: string;
}

interface AppliedJobsStore {
  jobs: Record<string, AppliedJobRecord>;
}

export function getLocalDateString(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export async function ensureStateDir(stateDir: string): Promise<void> {
  await mkdir(stateDir, { recursive: true });
}

export async function isAutomationPaused(stateDir: string): Promise<boolean> {
  try {
    await access(path.join(stateDir, "PAUSED"));
    return true;
  } catch {
    return false;
  }
}

export async function hasDailyMarker(
  stateDir: string,
  kind: "resume" | "apply" | "linkedin" | "email" | "auto-update",
  date = getLocalDateString(),
): Promise<boolean> {
  try {
    await access(path.join(stateDir, `${kind}-${date}.success`));
    return true;
  } catch {
    return false;
  }
}

export async function writeDailyMarker(
  stateDir: string,
  kind: "resume" | "apply" | "linkedin" | "email" | "auto-update",
  date = getLocalDateString(),
): Promise<void> {
  await ensureStateDir(stateDir);
  await atomicWriteFile(
    path.join(stateDir, `${kind}-${date}.success`),
    `${new Date().toISOString()}\n`,
  );
}

export async function loadAppliedJobs(stateDir: string): Promise<AppliedJobsStore> {
  const filePath = path.join(stateDir, "applied-jobs.json");
  const parsed = await readJsonSafe<AppliedJobsStore>(filePath, { jobs: {} });
  return parsed && typeof parsed.jobs === "object" ? parsed : { jobs: {} };
}

export async function saveAppliedJob(
  stateDir: string,
  record: AppliedJobRecord,
): Promise<void> {
  await ensureStateDir(stateDir);
  const store = await loadAppliedJobs(stateDir);
  store.jobs[record.jobId] = record;
  const filePath = path.join(stateDir, "applied-jobs.json");
  await atomicWriteJson(filePath, store, 0o600);
}

export type RunSlot = "am" | "pm";

export function getRunSlot(date = new Date()): RunSlot {
  return date.getHours() < 15 ? "am" : "pm";
}

export async function hasSlotMarker(
  stateDir: string,
  kind: "apply" | "linkedin",
  date = getLocalDateString(),
  slot = getRunSlot(),
): Promise<boolean> {
  try {
    await access(path.join(stateDir, `${kind}-${date}-${slot}.success`));
    return true;
  } catch {
    return false;
  }
}

export async function writeSlotMarker(
  stateDir: string,
  kind: "apply" | "linkedin",
  date = getLocalDateString(),
  slot = getRunSlot(),
): Promise<void> {
  await ensureStateDir(stateDir);
  await atomicWriteFile(
    path.join(stateDir, `${kind}-${date}-${slot}.success`),
    `${new Date().toISOString()}\n`,
  );
}

export async function getAllJobsForDate(
  stateDir: string,
  date = getLocalDateString(),
): Promise<AppliedJobRecord[]> {
  const store = await loadAppliedJobs(stateDir);
  return Object.values(store.jobs).filter((job) => job.date === date);
}

export async function getAppliedJobsForDate(
  stateDir: string,
  date = getLocalDateString(),
): Promise<AppliedJobRecord[]> {
  const store = await loadAppliedJobs(stateDir);
  return Object.values(store.jobs).filter(
    (job) => job.date === date && job.status === "applied",
  );
}

export function countAppliedToday(
  store: AppliedJobsStore,
  date = getLocalDateString(),
): number {
  return Object.values(store.jobs).filter(
    (job) => job.date === date && job.status === "applied",
  ).length;
}
