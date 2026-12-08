import { chromium } from "playwright";
import { loadConfig } from "./config.js";
import { getLinkedInProfileDir } from "./linkedin.js";
import { log } from "./logger.js";
import { ensureStateDir } from "./state.js";

async function main(): Promise<void> {
  const config = loadConfig();
  await ensureStateDir(config.stateDir);
  const profileDir = getLinkedInProfileDir(config.stateDir);

  log(`Opening persistent Chromium profile for LinkedIn login: ${profileDir}`);
  log("Sign in to LinkedIn (including any 2FA). Close the browser window when done.");

  const context = await chromium.launchPersistentContext(profileDir, {
    headless: false,
    viewport: { width: 1440, height: 1000 },
    permissions: ["geolocation"],
    geolocation: { latitude: 28.4595, longitude: 77.0266 },
  });

  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto("https://www.linkedin.com/login", {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });

  await new Promise<void>((resolve) => {
    context.on("close", () => resolve());
  });

  log("LinkedIn session saved. Future daily runs will reuse this session.");
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
