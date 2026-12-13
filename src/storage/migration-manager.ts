import { existsSync } from "node:fs";
import { cp, mkdir, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { atomicWriteFile } from "./atomic-writer.js";
import type { AppPaths } from "./storage-manager.js";

export function getLegacyV2StateDir(): string {
  if (process.platform === "win32") {
    const base =
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, "naukri-career-automation");
  }
  return path.join(os.homedir(), ".local", "state", "naukri-career-automation");
}

export function getLegacyV3RootDir(): string {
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

export interface MigrationResult {
  migrated: boolean;
  itemsCopied: string[];
  backupDir?: string;
}

export async function migrateFromV2IfNeeded(
  paths: AppPaths,
  legacyDir = getLegacyV2StateDir(),
  projectResumeDir = path.resolve("resume"),
): Promise<MigrationResult> {
  const markerPath = path.join(paths.state, ".v2-migrated");
  if (existsSync(markerPath)) {
    return { migrated: false, itemsCopied: [] };
  }

  const itemsCopied: string[] = [];
  const legacyV3Root = getLegacyV3RootDir();

  // 1. Migrate from CARAuto -> carauto if present
  if (legacyV3Root !== paths.root && existsSync(legacyV3Root)) {
    for (const sub of ["config", "profile", "resume", "state", "browser"]) {
      const srcSub = path.join(legacyV3Root, sub);
      const destSub = path.join(paths.root, sub);
      if (!existsSync(srcSub)) continue;
      const entries = await readdir(srcSub, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.name === ".v2-migrated" || entry.name === "carauto.lock") continue;
        const src = path.join(srcSub, entry.name);
        const dest = path.join(destSub, entry.name);
        if (!existsSync(dest)) {
          await cp(src, dest, { recursive: true });
          itemsCopied.push(`${sub}/${entry.name}`);
        }
      }
    }
  }

  // 2. Migrate from v2.0 state directory if present
  if (existsSync(legacyDir)) {
    const backupDir = path.join(
      paths.backups,
      `v2-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`,
    );
    await mkdir(backupDir, { recursive: true });
    await cp(legacyDir, backupDir, { recursive: true }).catch(() => {});

    const entries = await readdir(legacyDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const src = path.join(legacyDir, entry.name);
      if (entry.name === "linkedin-profile" && entry.isDirectory()) {
        const dest = path.join(paths.browser, "linkedin-profile");
        if (!existsSync(dest)) {
          await cp(src, dest, { recursive: true });
          itemsCopied.push("linkedin-profile/");
        }
        continue;
      }

      const dest = path.join(paths.state, entry.name);
      if (!existsSync(dest)) {
        await cp(src, dest, { recursive: true });
        itemsCopied.push(entry.name);
      }
    }
  }

  // 3. Seed carauto/resume from repo ./resume/ if carauto/resume has no PDFs yet
  const existingResumes = (await readdir(paths.resume).catch(() => [])).filter((f) =>
    /\.pdf$/i.test(f),
  );
  if (existingResumes.length === 0 && existsSync(projectResumeDir)) {
    const localPdfs = (await readdir(projectResumeDir).catch(() => [])).filter((f) =>
      /\.pdf$/i.test(f),
    );
    for (const pdf of localPdfs) {
      await cp(path.join(projectResumeDir, pdf), path.join(paths.resume, pdf));
      itemsCopied.push(`resume/${pdf}`);
    }
  }

  await atomicWriteFile(markerPath, `${new Date().toISOString()}\n`);
  return { migrated: itemsCopied.length > 0, itemsCopied };
}
