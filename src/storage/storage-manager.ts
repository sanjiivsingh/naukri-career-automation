import { existsSync } from "node:fs";
import { mkdir, readFile, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { atomicWriteJson } from "./atomic-writer.js";

export interface AppPaths {
  root: string;
  config: string;
  profile: string;
  resume: string;
  state: string;
  browser: string;
  logs: string;
  reports: string;
  cache: string;
  backups: string;
}

export function getAppDataRoot(): string {
  if (process.env.CARAUTO_HOME?.trim()) {
    return path.resolve(process.env.CARAUTO_HOME.trim());
  }
  if (process.platform === "win32") {
    const base =
      process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    return path.join(base, "CARAuto");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "CARAuto");
  }
  return path.join(os.homedir(), ".local", "share", "CARAuto");
}

export function getAppPaths(root = getAppDataRoot()): AppPaths {
  return {
    root,
    config: path.join(root, "config"),
    profile: path.join(root, "profile"),
    resume: path.join(root, "resume"),
    state: path.join(root, "state"),
    browser: path.join(root, "browser"),
    logs: path.join(root, "logs"),
    reports: path.join(root, "reports"),
    cache: path.join(root, "cache"),
    backups: path.join(root, "backups"),
  };
}

export async function ensureAppPaths(paths = getAppPaths()): Promise<AppPaths> {
  await Promise.all(
    Object.values(paths).map((dir) => mkdir(dir, { recursive: true })),
  );
  return paths;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

export interface ProcessLockHandle {
  lockPath: string;
  release: () => Promise<void>;
}

export async function acquireProcessLock(
  stateDir: string,
): Promise<ProcessLockHandle> {
  await mkdir(stateDir, { recursive: true });
  const lockPath = path.join(stateDir, "carauto.lock");

  if (existsSync(lockPath)) {
    try {
      const raw = await readFile(lockPath, "utf8");
      const existing = JSON.parse(raw) as { pid?: number; startedAt?: string };
      if (existing.pid && existing.pid !== process.pid && isPidAlive(existing.pid)) {
        throw new Error(
          `Another CARAuto instance is already running (PID ${existing.pid}, started ${existing.startedAt ?? "unknown"}).`,
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("already running")) {
        throw err;
      }
      // Stale or corrupt lockfile; safe to replace
    }
  }

  await atomicWriteJson(lockPath, {
    pid: process.pid,
    startedAt: new Date().toISOString(),
  });

  return {
    lockPath,
    release: async () => {
      await unlink(lockPath).catch(() => {});
    },
  };
}
