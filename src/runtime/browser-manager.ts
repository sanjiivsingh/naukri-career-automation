import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";

export interface BrowserStatus {
  installed: boolean;
  executablePath: string;
}

export function findPlaywrightCli(projectDir = process.cwd()): string | null {
  const candidates = [
    path.join(projectDir, "node_modules", "playwright", "cli.js"),
    path.join(path.dirname(process.execPath), "node_modules", "playwright", "cli.js"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function getBrowserStatus(): BrowserStatus {
  const executablePath = chromium.executablePath();
  return {
    installed: Boolean(executablePath && existsSync(executablePath)),
    executablePath,
  };
}

export function installBrowser(projectDir = process.cwd(), force = false): BrowserStatus {
  const cliPath = findPlaywrightCli(projectDir);
  const args = force
    ? ["install", "--force", "chromium"]
    : ["install", "chromium"];

  if (cliPath) {
    execFileSync(process.execPath, [cliPath, ...args], { stdio: "inherit" });
  } else {
    execFileSync("npx", ["playwright", ...args], {
      stdio: "inherit",
      shell: process.platform === "win32",
    });
  }

  return getBrowserStatus();
}

export async function verifyBrowserLaunch(): Promise<boolean> {
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.setContent("<h1>CARAuto OK</h1>");
    return true;
  } finally {
    await browser.close().catch(() => {});
  }
}
