import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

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

export async function selfUpdateFromRelease(
  currentVersion: string,
  stateDir: string,
): Promise<string> {
  const lockPath = path.join(stateDir, "carauto.lock");
  if (existsSync(lockPath)) {
    throw new Error("Cannot update while an active carauto run is in progress.");
  }

  const release = await fetchLatestRelease();
  if (!release) {
    return "No GitHub Releases published yet for this repository.";
  }

  if (compareVersions(release.tagName, currentVersion) <= 0) {
    return `carauto is already up to date (v${currentVersion}, latest ${release.tagName}).`;
  }

  const assetName = getExpectedBinaryAssetName();
  if (!assetName) {
    return `New version ${release.tagName} available, but no prebuilt binary for ${process.platform}/${process.arch}. Run 'git pull && npm install' instead.`;
  }

  const binAsset = release.assets.find((a) => a.name === assetName);
  const checksumAsset = release.assets.find((a) => /checksums\.txt/i.test(a.name));
  if (!binAsset || !checksumAsset) {
    return `Release ${release.tagName} is missing ${assetName} or checksums.txt.`;
  }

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

  const binRes = await fetch(binAsset.browser_download_url);
  if (!binRes.ok) throw new Error(`Failed to download ${assetName}`);
  const binBuffer = Buffer.from(await binRes.arrayBuffer());
  const actualHash = crypto.createHash("sha256").update(binBuffer).digest("hex");

  if (actualHash !== expectedHash) {
    throw new Error(
      `Checksum mismatch for ${assetName}! Expected ${expectedHash}, got ${actualHash}. Update aborted.`,
    );
  }

  // Only replace if running as standalone binary (not node/tsx)
  const exeName = path.basename(process.execPath).toLowerCase();
  if (exeName === "node" || exeName === "node.exe" || exeName === "bun") {
    return `Verified ${assetName} (${release.tagName}, SHA-256 OK). Running from Node source — update via 'git pull && npm run build'.`;
  }

  const currentExe = process.execPath;
  const backupExe = `${currentExe}.bak`;
  const tempExe = `${currentExe}.new`;

  try {
    await writeFile(tempExe, binBuffer, { mode: 0o755 });
    await copyFile(currentExe, backupExe);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EACCES" || code === "EPERM") {
      throw new Error(
        `Permission denied writing to ${path.dirname(currentExe)}. Run: sudo carauto update`,
      );
    }
    throw err;
  }
  try {
    await rename(tempExe, currentExe);
  } catch (err) {
    await copyFile(backupExe, currentExe).catch(() => {});
    await unlink(tempExe).catch(() => {});
    throw err;
  }

  return `Successfully updated carauto to ${release.tagName} (checksum verified).`;
}
