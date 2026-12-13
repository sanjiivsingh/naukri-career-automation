import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { getAppPaths } from "../storage/storage-manager.js";

/**
 * Centralized resume directory resolver used across setup, doctor, verify,
 * resume commands, Semi mode, and Full mode.
 *
 * Canonical directory:
 *   macOS:   ~/Library/Application Support/carauto/resume
 *   Windows: %APPDATA%\carauto\resume
 *   Linux:   ~/.local/share/carauto/resume
 *
 * Override: CARAUTO_RESUME_DIR environment variable.
 */
export async function resolveResumeDirectory(): Promise<string> {
  const override = process.env.CARAUTO_RESUME_DIR?.trim();
  const targetDir = override
    ? path.resolve(override)
    : getAppPaths().resume;

  if (!existsSync(targetDir)) {
    await mkdir(targetDir, { recursive: true });
  }
  return targetDir;
}
