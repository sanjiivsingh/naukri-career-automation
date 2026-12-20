import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { getAppDataRoot } from "../storage/storage-manager.js";
import { getChromium, getPlaywrightSearchDirs } from "./playwright-loader.js";

export const PLAYWRIGHT_RUNTIME_VERSION = "1.58.2";

export interface BrowserStatus {
  installed: boolean;
  executablePath: string;
}

function isSeaRuntime(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sea = require("node:sea") as { isSea?: () => boolean };
    return Boolean(sea.isSea?.());
  } catch {
    return false;
  }
}

export function findPlaywrightCli(projectDir = process.cwd()): string | null {
  for (const pwDir of getPlaywrightSearchDirs(projectDir)) {
    const cli = path.join(pwDir, "cli.js");
    if (existsSync(cli)) return cli;
  }
  return null;
}

export function getBrowserStatus(): BrowserStatus {
  try {
    const executablePath = getChromium().executablePath();
    return {
      installed: Boolean(executablePath && existsSync(executablePath)),
      executablePath,
    };
  } catch {
    return { installed: false, executablePath: "(playwright runtime not found)" };
  }
}

export function installBrowser(projectDir = process.cwd(), force = false): BrowserStatus {
  let cliPath = findPlaywrightCli(projectDir);
  const args = force
    ? ["install", "--force", "chromium"]
    : ["install", "chromium"];

  if (!cliPath) {
    // Bootstrap Playwright runtime into appData/runtime for standalone binaries
    const runtimeDir = path.join(getAppDataRoot(), "runtime");
    mkdirSync(runtimeDir, { recursive: true });
    try {
      execFileSync(
        "npm",
        ["install", "--prefix", runtimeDir, "--no-save", `playwright@${PLAYWRIGHT_RUNTIME_VERSION}`],
        { stdio: "inherit", shell: process.platform === "win32" },
      );
      cliPath = findPlaywrightCli(projectDir);
    } catch {
      // Fall through to npx --yes if npm prefix install fails
    }
  }

  if (cliPath) {
    const nodeBin = isSeaRuntime() ? "node" : process.execPath;
    execFileSync(nodeBin, [cliPath, ...args], {
      stdio: "inherit",
      shell: isSeaRuntime() && process.platform === "win32",
    });
  } else {
    execFileSync("npx", ["--yes", `playwright@${PLAYWRIGHT_RUNTIME_VERSION}`, ...args], {
      stdio: "inherit",
      shell: process.platform === "win32",
    });
  }

  return getBrowserStatus();
}

export async function verifyBrowserLaunch(): Promise<boolean> {
  const browser = await getChromium().launch({ headless: true });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.setContent("<h1>carauto OK</h1>");
    return true;
  } finally {
    await browser.close().catch(() => {});
  }
}
