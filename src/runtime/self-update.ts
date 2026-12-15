import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { log, logWarn } from "../logger.js";
import { getLocalDateString, hasDailyMarker, writeDailyMarker } from "../state.js";

const REPO_API_LATEST =
  "https://api.github.com/repos/sanjiivsingh/naukri-career-automation/releases/latest";

export interface ReleaseInfo {
  tagName: string;
  body: string;
  assets: Array<{ name: string; browser_download_url: string }>;
}

export function getExpectedBinaryAssetName(): string | null {
  if (process.platform === "win32" && process.arch === "x64") {
    return "carauto-windows-x64.exe";
  }
  if (process.platform === "darwin" && process.arch === "arm64") {
    return "carauto-macos-arm64";
  }
  if (process.platform === "darwin" && process.arch === "x64") {
    return "carauto-macos-x64";
  }
  return null;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => Number(n) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) > (pb[i] ?? 0)) return 1;
    if ((pa[i] ?? 0) < (pb[i] ?? 0)) return -1;
  }
  return 0;
}

export async function fetchLatestRelease(): Promise<ReleaseInfo | null> {
  const res = await fetch(REPO_API_LATEST, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "carauto-updater" },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    tag_name?: string;
    body?: string;
    assets?: Array<{ name: string; browser_download_url: string }>;
  };
  if (!data.tag_name) return null;
  return {
    tagName: data.tag_name,
    body: data.body ?? "",
    assets: data.assets ?? [],
  };
}

function startSpinner(initialText: string): {
  update: (text: string) => void;
  stop: (finalLine?: string) => void;
} {
  const frames =
    process.platform === "win32"
      ? ["|", "/", "-", "\\"]
      : ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  let text = initialText;
  let idx = 0;

  if (!process.stdout.isTTY) {
    console.log(`  ${text}`);
    return {
      update: (next: string) => {
        if (next !== text) {
          text = next;
          console.log(`  ${text}`);
        }
      },
      stop: (finalLine?: string) => {
        if (finalLine) console.log(finalLine);
      },
    };
  }

  const render = () => {
    const frame = frames[idx % frames.length];
    idx++;
    process.stdout.write(`\r  ${frame} ${text}   `);
  };
  render();
  const timer = setInterval(render, 90);

  return {
    update: (next: string) => {
      text = next;
    },
    stop: (finalLine?: string) => {
      clearInterval(timer);
      process.stdout.write("\r" + " ".repeat(Math.min(100, text.length + 12)) + "\r");
      if (finalLine) console.log(finalLine);
    },
  };
}

function printReleaseNotes(tagName: string, body: string): void {
  const trimmed = body.trim();
  if (!trimmed) return;
  console.log(`\n  --- Release Notes (${tagName}) ---`);
  for (const line of trimmed.split(/\r?\n/).slice(0, 30)) {
    console.log(`  ${line}`);
  }
  console.log("  --------------------------------\n");
}

async function downloadWithProgress(
  url: string,
  label: string,
  spinner: ReturnType<typeof startSpinner>,
): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${label} (HTTP ${res.status})`);
  const total = Number(res.headers.get("content-length") || "0");
  if (!res.body) {
    return Buffer.from(await res.arrayBuffer());
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      received += value.byteLength;
      const mb = (received / (1024 * 1024)).toFixed(1);
      if (total > 0) {
        const pct = Math.min(100, Math.round((received / total) * 100));
        const totalMb = (total / (1024 * 1024)).toFixed(1);
        spinner.update(`Downloading ${label}... ${pct}% (${mb}/${totalMb} MB)`);
      } else {
        spinner.update(`Downloading ${label}... ${mb} MB`);
      }
    }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

export interface SelfUpdateResult {
  updated: boolean;
  message: string;
  tagName?: string;
}

export async function selfUpdateFromRelease(
  currentVersion: string,
  stateDir: string,
  options: { silent?: boolean } = {},
): Promise<SelfUpdateResult> {
  const lockPath = path.join(stateDir, "carauto.lock");
  if (existsSync(lockPath)) {
    throw new Error("Cannot update while an active carauto run is in progress.");
  }

  const spinner = options.silent
    ? { update: () => {}, stop: () => {} }
    : startSpinner("Checking latest GitHub release...");
  let release: ReleaseInfo | null = null;
  try {
    release = await fetchLatestRelease();
  } catch (err) {
    spinner.stop();
    throw err;
  }

  if (!release) {
    spinner.stop();
    return { updated: false, message: "No GitHub Releases published yet for this repository." };
  }

  if (compareVersions(release.tagName, currentVersion) <= 0) {
    spinner.stop();
    return {
      updated: false,
      message: `carauto is already up to date (v${currentVersion}, latest ${release.tagName}).`,
    };
  }

  spinner.stop(`  Found new release: ${release.tagName} (current v${currentVersion})`);
  if (!options.silent) {
    printReleaseNotes(release.tagName, release.body);
  }

  const assetName = getExpectedBinaryAssetName();
  if (!assetName) {
    return {
      updated: false,
      message: `New version ${release.tagName} available, but no prebuilt binary for ${process.platform}/${process.arch}. Run 'git pull && npm install && npm run build' instead.`,
    };
  }

  const binAsset = release.assets.find((a) => a.name === assetName);
  const checksumAsset = release.assets.find((a) => /checksums\.txt/i.test(a.name));
  if (!binAsset || !checksumAsset) {
    return {
      updated: false,
      message: `Release ${release.tagName} is missing ${assetName} or checksums.txt.`,
    };
  }

  const installSpinner = options.silent
    ? { update: () => {}, stop: () => {} }
    : startSpinner("Downloading checksums.txt...");
  let binBuffer: Buffer;
  try {
    const checksumRes = await fetch(checksumAsset.browser_download_url);
    if (!checksumRes.ok) throw new Error("Failed to download checksums.txt");
    const checksumText = await checksumRes.text();
    const expectedLine = checksumText
      .split(/\r?\n/)
      .find((line) => line.includes(assetName));
    const expectedHash = expectedLine?.trim().split(/\s+/)[0]?.toLowerCase();
    if (!expectedHash) {
      throw new Error(`Checksum for ${assetName} not found in checksums.txt.`);
    }

    binBuffer = await downloadWithProgress(
      binAsset.browser_download_url,
      assetName,
      installSpinner,
    );

    installSpinner.update("Verifying SHA-256 checksum...");
    const actualHash = crypto.createHash("sha256").update(binBuffer).digest("hex");
    if (actualHash !== expectedHash) {
      throw new Error(
        `Checksum mismatch for ${assetName}! Expected ${expectedHash}, got ${actualHash}. Update aborted.`,
      );
    }

    // Only replace if running as standalone binary (not node/tsx)
    const exeName = path.basename(process.execPath).toLowerCase();
    if (exeName === "node" || exeName === "node.exe" || exeName === "bun") {
      installSpinner.stop();
      return {
        updated: false,
        message: `Verified ${assetName} (${release.tagName}, SHA-256 OK). Running from Node source — update via 'git pull && npm run build'.`,
      };
    }

    installSpinner.update(`Installing ${release.tagName}...`);
    const currentExe = process.execPath;
    const backupExe = `${currentExe}.bak`;
    const tempExe = `${currentExe}.new`;

    try {
      await writeFile(tempExe, binBuffer, { mode: 0o755 });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "EACCES" || code === "EPERM") {
        throw new Error(
          process.platform === "win32"
            ? `Permission denied updating ${currentExe}. Close other carauto windows or run PowerShell as Administrator.`
            : `Permission denied writing to ${path.dirname(currentExe)}. Run: sudo carauto update`,
        );
      }
      throw err;
    }

    if (process.platform === "win32") {
      // Windows locks running .exe files against overwrite, but allows renaming them
      await unlink(backupExe).catch(() => {});
      try {
        await rename(currentExe, backupExe);
        await rename(tempExe, currentExe);
      } catch (err) {
        if (!existsSync(currentExe) && existsSync(backupExe)) {
          await rename(backupExe, currentExe).catch(() => {});
        }
        await unlink(tempExe).catch(() => {});
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === "EACCES" || code === "EPERM" || code === "EBUSY") {
          throw new Error(
            `Permission denied or file locked updating ${currentExe}. Close other carauto windows or run PowerShell as Administrator.`,
          );
        }
        throw err;
      }
    } else {
      await copyFile(currentExe, backupExe);
      try {
        await rename(tempExe, currentExe);
      } catch (err) {
        await copyFile(backupExe, currentExe).catch(() => {});
        await unlink(tempExe).catch(() => {});
        throw err;
      }
    }

    installSpinner.stop();
    return {
      updated: true,
      tagName: release.tagName,
      message: `Successfully updated carauto to ${release.tagName} (checksum verified).`,
    };
  } catch (err) {
    installSpinner.stop();
    throw err;
  }
}

export async function autoUpdateIfNeeded(
  currentVersion: string,
  stateDir: string,
): Promise<boolean> {
  if (process.env.CARAUTO_REEXECED === "1") return false;
  const exeName = path.basename(process.execPath).toLowerCase();
  if (exeName === "node" || exeName === "node.exe" || exeName === "bun") {
    return false;
  }

  const today = getLocalDateString();
  if (await hasDailyMarker(stateDir, "auto-update", today)) return false;
  await writeDailyMarker(stateDir, "auto-update", today).catch(() => {});

  try {
    const res = await selfUpdateFromRelease(currentVersion, stateDir, { silent: true });
    if (res.updated) {
      log(`Auto-updated carauto to ${res.tagName}. Restarting with new version...`);
      execFileSync(process.execPath, process.argv.slice(1), {
        stdio: "inherit",
        env: { ...process.env, CARAUTO_REEXECED: "1" },
      });
      return true;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logWarn(`Daily auto-update check skipped: ${msg}`);
  }
  return false;
}
