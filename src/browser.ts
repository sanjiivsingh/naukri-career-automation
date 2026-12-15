import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext, Locator, Page } from "playwright";
import type { AppConfig } from "./config.js";
import { log } from "./logger.js";

export const MINIMIZED_BROWSER_ARGS = [
  "--start-minimized",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
];

export async function grantAutomationGeolocation(
  context: BrowserContext,
  origins: string[] = ["https://www.naukri.com", "https://www.linkedin.com"],
): Promise<void> {
  for (const origin of origins) {
    await context.grantPermissions(["geolocation"], { origin }).catch(() => {});
  }
}

export function getOptionalGeolocationOption(): {
  geolocation?: { latitude: number; longitude: number };
} {
  const lat = Number(process.env.GEO_LAT);
  const lon = Number(process.env.GEO_LON);
  if (
    process.env.GEO_LAT?.trim() &&
    process.env.GEO_LON?.trim() &&
    Number.isFinite(lat) &&
    Number.isFinite(lon)
  ) {
    return { geolocation: { latitude: lat, longitude: lon } };
  }
  return {};
}

export async function minimizeBrowserWindow(
  context: BrowserContext,
  page: Page,
): Promise<void> {
  try {
    const cdp = await context.newCDPSession(page);
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", {
      windowId,
      bounds: { windowState: "minimized" },
    });
    await cdp.detach().catch(() => {});
  } catch {
    // Non-fatal if CDP window bounds are unavailable
  }
}

export async function humanDelay(minMs = 900, maxMs = 2200): Promise<void> {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function firstVisible(candidates: Locator[]): Promise<Locator | null> {
  for (const locator of candidates) {
    try {
      const count = await locator.count();
      for (let index = 0; index < Math.min(count, 10); index++) {
        const candidate = locator.nth(index);
        if (await candidate.isVisible().catch(() => false)) {
          return candidate;
        }
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export async function checkSecurityChallenge(page: Page): Promise<void> {
  const body = (
    await page
      .locator("body")
      .innerText()
      .catch(() => "")
  ).slice(0, 12000);

  if (
    /access denied|you don't have permission to access|verify you are human|unusual activity|security verification|captcha/i.test(
      body,
    )
  ) {
    throw new Error(
      "Naukri displayed a security or access challenge. Automation stopped. Complete any verification manually.",
    );
  }
}

export async function saveDiagnostics(
  artifactsDir: string,
  page: Page | undefined,
  error: unknown,
  extra: Record<string, unknown> = {},
): Promise<void> {
  try {
    await mkdir(artifactsDir, { recursive: true });
    if (page) {
      await page
        .screenshot({
          path: path.join(artifactsDir, "failure.png"),
          fullPage: false,
        })
        .catch(() => {});
    }

    const diagnostic = {
      timestamp: new Date().toISOString(),
      url: page?.url() ?? null,
      title: await page?.title().catch(() => "unavailable"),
      reason: error instanceof Error ? error.message : String(error),
      ...extra,
      note: "Credentials, cookies, field values and browser storage are not recorded.",
    };

    await writeFile(
      path.join(artifactsDir, "failure.json"),
      JSON.stringify(diagnostic, null, 2),
      { mode: 0o600 },
    );
    log("Failure diagnostics saved to artifacts/.");
  } catch {
    log("Could not save failure diagnostics.");
  }
}

export async function login(page: Page, config: AppConfig): Promise<void> {
  try {
    await page.goto("https://www.naukri.com/nlogin/login", {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
  } catch {
    await page.waitForTimeout(4000);
    await page.goto("https://www.naukri.com/nlogin/login", {
      waitUntil: "commit",
      timeout: 60000,
    });
    await page
      .locator('input[placeholder="Enter Email ID / Username"]')
      .waitFor({ state: "visible", timeout: 25000 })
      .catch(() => {});
  }

  await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  await checkSecurityChallenge(page);

  const userField = page.locator('input[placeholder="Enter Email ID / Username"]');
  const passwordField = page.locator('input[placeholder="Enter Password"]');

  if (
    (await userField.count()) !== 1 ||
    (await passwordField.count()) !== 1 ||
    !(await userField.isVisible().catch(() => false)) ||
    !(await passwordField.isVisible().catch(() => false))
  ) {
    throw new Error("Expected exactly one visible username field and password field.");
  }

  await userField.fill(config.username);
  await passwordField.fill(config.password);

  const loginButton = await firstVisible([
    page.getByRole("button", { name: "Login", exact: true }),
    page.locator('button[type="submit"]'),
  ]);

  if (!loginButton) {
    throw new Error("Login button not found.");
  }

  await loginButton.click();
  await page.waitForTimeout(2500);
  await checkSecurityChallenge(page);

  if (/nlogin\/login/i.test(page.url())) {
    const body = (
      await page
        .locator("body")
        .innerText()
        .catch(() => "")
    ).slice(0, 6000);

    if (/incorrect|invalid password|wrong password/i.test(body)) {
      throw new Error("Naukri rejected the login. Check credentials manually.");
    }

    throw new Error("Login could not be confirmed. The login page is still open.");
  }

  log("Login confirmed.");
}
