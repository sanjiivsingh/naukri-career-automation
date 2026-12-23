import crypto from "node:crypto";
import { rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { recordUnansweredQuestion } from "./application/unanswered-store.js";
import type { ScreeningInteractionContext } from "./apply-jobs.js";
import { getChromium } from "./runtime/playwright-loader.js";
import {
  firstVisible,
  getOptionalGeolocationOption,
  grantAutomationGeolocation,
  humanDelay,
  MINIMIZED_BROWSER_ARGS,
  minimizeBrowserWindow,
} from "./browser.js";
import type { AppConfig } from "./config.js";
import { scoreJobMatch, evaluateInternationalJd, type JobListing } from "./job-matcher.js";
import { log, logWarn } from "./logger.js";
import { promptSemiQuestion } from "./modes/semi/question-interaction.js";
import { matchBestOption, resolveCandidateAnswer } from "./profile/answer-resolver.js";
import type { ResumeProfile } from "./resume-parser.js";
import type { ResolvedResume } from "./resume.js";
import {
  getLocalDateString,
  loadAppliedJobs,
  saveAppliedJob,
  type JobOutcomeStatus,
} from "./state.js";
import { recordMarketTrends } from "./trends.js";

export function getLinkedInProfileDir(stateDir: string): string {
  // macOS TCC blocks Chromium SingletonLock readlink inside ~/Library/Application Support/
  if (process.platform === "darwin") {
    return path.join(os.homedir(), ".carauto", "linkedin-profile");
  }
  return path.join(stateDir, "linkedin-profile");
}

export async function loginLinkedInInteractive(stateDir: string): Promise<void> {
  const profileDir = getLinkedInProfileDir(stateDir);
  log(`Opening persistent Chromium profile for LinkedIn login: ${profileDir}`);
  log("Sign in to LinkedIn (including any 2FA). Close the browser window when done.");

  const context = await getChromium().launchPersistentContext(profileDir, {
    headless: false,
    viewport: { width: 1440, height: 1000 },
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

async function computeFileHash(filePath: string): Promise<string> {
  const buf = await readFile(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

async function ensureLinkedInLoggedIn(page: Page): Promise<boolean> {
  await page.goto("https://www.linkedin.com/feed/", {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForTimeout(2000);

  const url = page.url();
  if (/\/login|\/uas\/login|\/checkpoint|authwall/i.test(url)) {
    logWarn(
      "LinkedIn session is not authenticated or hit a checkpoint. " +
        "Run 'carauto linkedin-login' manually once to sign in.",
    );
    return false;
  }

  return true;
}

async function syncLinkedInResume(
  page: Page,
  resume: ResolvedResume,
  config: AppConfig,
): Promise<void> {
  const hashFile = path.join(config.stateDir, "linkedin-resume-hash.txt");
  const currentHash = await computeFileHash(resume.resumePath);
  const previousHash = await readFile(hashFile, "utf8").catch(() => "");

  if (previousHash.trim() === currentHash) {
    log("LinkedIn resume is already up to date (unchanged PDF hash).");
    return;
  }

  log("Syncing updated resume PDF to LinkedIn Application Settings...");
  await page.goto("https://www.linkedin.com/jobs/application-settings/", {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForTimeout(2500);

  if (/\/login|\/checkpoint/i.test(page.url())) {
    logWarn("LinkedIn redirected to login during resume sync. Skipping.");
    return;
  }

  const fileInput = page.locator('input[type="file"]').first();
  if ((await fileInput.count()) > 0) {
    await fileInput.setInputFiles(resume.resumePath);
    await page.waitForTimeout(3000);
    if (!config.dryRun) {
      await writeFile(hashFile, `${currentHash}\n`, "utf8");
    }
    log(`LinkedIn resume uploaded: ${resume.filename}`);
    return;
  }

  const uploadBtn = await firstVisible([
    page.getByRole("button", { name: /upload resume/i }),
    page.getByText(/upload resume/i).first(),
  ]);

  if (!uploadBtn) {
    logWarn("LinkedIn resume upload control not found on application-settings page.");
    return;
  }

  const chooserPromise = page.waitForEvent("filechooser", { timeout: 8000 });
  await uploadBtn.click();
  const chooser = await chooserPromise;
  await chooser.setFiles(resume.resumePath);
  await page.waitForTimeout(3000);

  if (!config.dryRun) {
    await writeFile(hashFile, `${currentHash}\n`, "utf8");
  }
  log(`LinkedIn resume uploaded: ${resume.filename}`);
}

export function buildLinkedInSearchUrl(
  keyword: string,
  config: AppConfig,
  locationOverride?: string,
): string {
  const params = new URLSearchParams({
    keywords: keyword,
    location: locationOverride || config.linkedinLocation,
    f_TPR: "r604800", // Past week (7 days)
    sortBy: "DD", // Most recent / latest jobs first
  });
  if (config.linkedinEasyApplyOnly) {
    params.set("f_AL", "true"); // Easy Apply only when explicitly enabled
  }
  if (config.linkedinRemoteOnly) {
    params.set("f_WT", "2"); // LinkedIn Remote work-type filter
  }
  return `https://www.linkedin.com/jobs/search/?${params.toString()}`;
}

async function extractLinkedInCards(page: Page): Promise<JobListing[]> {
  return page.evaluate(() => {
    const seenIds = new Set<string>();
    const results: JobListing[] = [];

    const legacyCards = Array.from(
      document.querySelectorAll(
        "li[data-occludable-job-id], div.job-card-container[data-job-id]",
      ),
    );

    for (const card of legacyCards) {
      const footerText =
        (
          card.querySelector(
            ".job-card-container__footer-job-state, .job-card-container__footer-item, .job-card-list__footer-wrapper",
          ) as HTMLElement | null
        )?.textContent
          ?.replace(/\s+/g, " ")
          .trim() ?? "";
      if (/\bapplied\b/i.test(footerText)) continue;

      const id =
        card.getAttribute("data-occludable-job-id")?.trim() ||
        card.getAttribute("data-job-id")?.trim() ||
        "";
      const linkEl = card.querySelector("a.job-card-list__title, a.job-card-container__link") as HTMLAnchorElement | null;
      const title = linkEl?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      if (!id || !title || seenIds.has(id)) continue;
      seenIds.add(id);

      const company =
        (card.querySelector(".artdeco-entity-lockup__subtitle, .job-card-container__primary-description") as HTMLElement | null)
          ?.textContent?.replace(/\s+/g, " ").trim() ?? "Unknown Company";

      const location =
        (card.querySelector(".job-card-container__metadata-wrapper li, .artdeco-entity-lockup__caption") as HTMLElement | null)
          ?.textContent?.replace(/\s+/g, " ").trim() ?? "";

      results.push({
        jobId: `li:${id}`,
        title,
        company,
        experienceText: "",
        location,
        postedAgeText: "1 day ago",
        snippet: (card as HTMLElement).innerText?.replace(/\s+/g, " ").trim() ?? "",
        url: `https://www.linkedin.com/jobs/view/${id}/`,
      });
    }

    // LinkedIn 2026 /jobs/search-results/ UI uses componentkey="job-card-component-ref-<id>"
    const refCards = Array.from(
      document.querySelectorAll('div[componentkey^="job-card-component-ref-"]'),
    );
    for (const card of refCards) {
      const ck = card.getAttribute("componentkey") ?? "";
      const id = ck.replace("job-card-component-ref-", "").trim();
      if (!id || seenIds.has(id)) continue;

      const rawText = (card as HTMLElement).innerText ?? "";
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) continue;

      // Skip already-applied jobs (footer/status line contains "Applied")
      if (lines.some((l) => /\bapplied\b/i.test(l) && !/easy apply/i.test(l))) {
        continue;
      }

      const title = lines[0]
        .replace(/^Selected,\s*/i, "")
        .replace(/\s*\(Verified job\)\s*$/i, "")
        .trim();
      if (!title) continue;
      seenIds.add(id);

      // Next distinct line (skipping duplicate title line if present) is usually company
      let idx = 1;
      if (lines[idx] && lines[idx].toLowerCase() === title.toLowerCase()) idx++;
      const company = lines[idx] || "Unknown Company";
      const location = lines[idx + 1] || "";

      results.push({
        jobId: `li:${id}`,
        title,
        company,
        experienceText: "",
        location,
        postedAgeText: "1 day ago",
        snippet: rawText.replace(/\s+/g, " ").trim(),
        url: `https://www.linkedin.com/jobs/view/${id}/`,
      });
    }

    return results;
  });
}

async function dismissEasyApplyModal(page: Page): Promise<void> {
  const closeBtn = await firstVisible([
    page.locator('button[aria-label="Dismiss"]'),
    page.getByRole("button", { name: /dismiss/i }),
  ]);
  if (closeBtn) {
    await closeBtn.click().catch(() => {});
    await page.waitForTimeout(800);
    const discardBtn = await firstVisible([
      page.getByRole("button", { name: /discard/i }),
    ]);
    if (discardBtn) {
      await discardBtn.click().catch(() => {});
    }
  }
}

async function resolveOrPromptLinkedInField(
  questionText: string,
  options: string[],
  job: JobListing,
  config: AppConfig,
  resumeRawText: string,
  screeningCtx?: ScreeningInteractionContext,
): Promise<string | null> {
  if (screeningCtx) {
    const res = resolveCandidateAnswer(
      questionText,
      screeningCtx.candidateProfile,
      resumeRawText,
      "linkedin",
    );
    if (res.resolved && res.value) {
      return res.value;
    }
    if (
      screeningCtx.mode === "semi" &&
      screeningCtx.rl &&
      screeningCtx.profileManager
    ) {
      const semi = await promptSemiQuestion(
        screeningCtx.rl,
        job.title,
        job.company,
        questionText,
        options.slice(0, 10),
        res.reason,
        screeningCtx.candidateProfile,
        screeningCtx.profileManager,
        "linkedin",
      );
      if (semi.action === "answered" && semi.answer) {
        return semi.answer;
      }
    }
    if (!config.dryRun) {
      await recordUnansweredQuestion(config.stateDir, {
        question: questionText,
        options: options.slice(0, 10),
        platform: "linkedin",
        jobTitle: job.title,
        company: job.company,
        reason: res.reason,
      }).catch(() => {});
    }
    return null;
  }

  if (/experience|years|how many/i.test(questionText)) {
    return String(config.experienceYears);
  }
  if (/notice/i.test(questionText)) {
    return String(config.noticePeriodDays);
  }
  return null;
}

async function fillLinkedInInputs(
  page: Page,
  job: JobListing,
  config: AppConfig,
  resumeRawText: string,
  screeningCtx?: ScreeningInteractionContext,
): Promise<void> {
  const modal = page.locator(".jobs-easy-apply-modal").first();
  if ((await modal.count()) === 0) return;

  // 1. Text / Number inputs
  const inputs = modal.locator(
    "input[type='text']:not([disabled]), input[type='number']:not([disabled])",
  );
  const count = await inputs.count();
  for (let i = 0; i < Math.min(count, 10); i++) {
    const input = inputs.nth(i);
    if (!(await input.isVisible().catch(() => false))) continue;
    const val = (await input.inputValue().catch(() => "")).trim();
    if (val) continue;

    const id = await input.getAttribute("id");
    let labelText = (await input.getAttribute("aria-label").catch(() => "")) ?? "";
    if (id) {
      const label = modal.locator(`label[for="${id}"]`).first();
      labelText += " " + (await label.innerText().catch(() => ""));
    }
    labelText = labelText.replace(/\s+/g, " ").trim();
    if (!labelText) continue;

    const answer = await resolveOrPromptLinkedInField(
      labelText,
      [],
      job,
      config,
      resumeRawText,
      screeningCtx,
    );
    if (answer) {
      const inputType = await input.getAttribute("type").catch(() => "text");
      const cleanVal =
        inputType === "number" ? answer.replace(/[^0-9.]/g, "") || answer : answer;
      await input.fill(cleanVal).catch(() => {});
    }
  }

  // 2. <select> dropdowns
  const selects = modal.locator("select:not([disabled])");
  const selectCount = await selects.count();
  for (let i = 0; i < Math.min(selectCount, 10); i++) {
    const sel = selects.nth(i);
    if (!(await sel.isVisible().catch(() => false))) continue;
    const current = (await sel.inputValue().catch(() => "")).trim();
    if (current && !/^select/i.test(current)) continue;

    const id = await sel.getAttribute("id");
    let labelText = (await sel.getAttribute("aria-label").catch(() => "")) ?? "";
    if (id) {
      const label = modal.locator(`label[for="${id}"]`).first();
      labelText += " " + (await label.innerText().catch(() => ""));
    }
    labelText = labelText.replace(/\s+/g, " ").trim();
    const optTexts = (
      await sel.locator("option").allInnerTexts().catch(() => [])
    )
      .map((s) => s.trim())
      .filter((s) => s && !/^select\b/i.test(s));
    if (!labelText || optTexts.length === 0) continue;

    const desired = await resolveOrPromptLinkedInField(
      labelText,
      optTexts,
      job,
      config,
      resumeRawText,
      screeningCtx,
    );
    if (desired) {
      const matched = matchBestOption(desired, optTexts, labelText);
      if (matched) {
        await sel.selectOption({ label: matched }).catch(() => {});
      }
    }
  }

  // 3. Radio button fieldsets
  const fieldsets = modal.locator("fieldset");
  const fsCount = await fieldsets.count();
  for (let i = 0; i < Math.min(fsCount, 10); i++) {
    const fs = fieldsets.nth(i);
    if (!(await fs.isVisible().catch(() => false))) continue;
    const checked = await fs.locator("input[type='radio']:checked").count().catch(() => 0);
    if (checked > 0) continue;

    const questionText = (
      await fs.locator("legend, span[aria-hidden='true']").first().innerText().catch(() => "")
    )
      .replace(/\s+/g, " ")
      .trim();
    const radioLabels = (
      await fs.locator("label").allInnerTexts().catch(() => [])
    )
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (!questionText || radioLabels.length === 0) continue;

    const desired = await resolveOrPromptLinkedInField(
      questionText,
      radioLabels,
      job,
      config,
      resumeRawText,
      screeningCtx,
    );
    if (desired) {
      const matched = matchBestOption(desired, radioLabels, questionText);
      if (matched) {
        const idx = radioLabels.indexOf(matched);
        if (idx >= 0) {
          await fs.locator("label").nth(idx).click().catch(() => {});
        }
      }
    }
  }

  // 4. Consent / terms checkboxes
  const checkboxes = modal.locator("input[type='checkbox']:not(:checked)");
  const cbCount = await checkboxes.count();
  for (let i = 0; i < Math.min(cbCount, 5); i++) {
    const cb = checkboxes.nth(i);
    const id = await cb.getAttribute("id");
    const labelText = id
      ? await modal.locator(`label[for="${id}"]`).first().innerText().catch(() => "")
      : "";
    if (/agree|consent|confirm|terms|privacy|acknowledge/i.test(labelText)) {
      await cb.check({ force: true }).catch(() => {});
    }
  }
}

async function applyExternalLinkedInJob(
  page: Page,
  job: JobListing,
  resume: ResolvedResume,
  config: AppConfig,
  resumeProfile: ResumeProfile,
  screeningCtx?: ScreeningInteractionContext,
): Promise<{ status: JobOutcomeStatus; reason: string }> {
  const applyBtn = await firstVisible([
    page.locator("button.jobs-apply-button:not(:has-text('Easy Apply'))").first(),
    page.locator("a.jobs-apply-button").first(),
    page.getByRole("button", { name: /^apply$/i }).first(),
    page.getByRole("link", { name: /^apply$/i }).first(),
  ]);
  if (!applyBtn) {
    return { status: "skipped_external", reason: "No Easy Apply or external Apply button found" };
  }

  if (config.dryRun) {
    return {
      status: "dry_run_match",
      reason: "DRY_RUN enabled; external Apply button verified",
    };
  }

  const context = page.context();
  const pagePromise = context.waitForEvent("page", { timeout: 10000 }).catch(() => null);
  await applyBtn.click().catch(() => {});
  const extPage = await pagePromise;
  if (!extPage) {
    return { status: "skipped_external", reason: "External application did not open a new tab" };
  }

  try {
    await extPage.waitForLoadState("domcontentloaded", { timeout: 20000 }).catch(() => {});
    await extPage.waitForTimeout(2000);

    const bodyText = (await extPage.locator("body").innerText().catch(() => "")).toLowerCase();
    if (/captcha|verify you are human|cloudflare|turnstile|hcaptcha|recaptcha/i.test(bodyText)) {
      return { status: "skipped_external", reason: "Security/CAPTCHA challenge on external portal" };
    }
    if (/create an account|sign in to apply|already have an account/i.test(bodyText) && !(await extPage.locator("input[type='file']").count())) {
      return { status: "skipped_external", reason: "External portal requires account creation or login" };
    }

    const fileInput = extPage.locator("input[type='file']").first();
    if (await fileInput.count()) {
      await fileInput.setInputFiles(resume.resumePath).catch(() => {});
      await extPage.waitForTimeout(800);
    }

    const emailMatch = resumeProfile.rawText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const phoneMatch = resumeProfile.rawText.match(/(?:\+?\d[\d\s-]{8,15}\d)/);
    const emailVal = emailMatch?.[0] || config.reportEmail || config.username || "";
    const phoneVal = phoneMatch?.[0]?.replace(/\s+/g, " ").trim() || "";
    const firstNameLine = resumeProfile.rawText.split(/\r?\n/).map((l) => l.trim()).find((l) => /^[A-Za-z][A-Za-z\s]{2,40}$/.test(l)) || "Sanjeev Kumar Singh";
    const fullName = firstNameLine;
    const nameParts = fullName.trim().split(/\s+/);
    const firstName = nameParts[0] || "Sanjeev";
    const lastName = nameParts.slice(1).join(" ") || "Singh";

    const inputs = await extPage.locator("input:not([type='hidden']):not([type='file']):not([type='submit']):not([type='button']), textarea").all();
    for (const inp of inputs) {
      if (!(await inp.isVisible().catch(() => false))) continue;
      const cur = (await inp.inputValue().catch(() => "")).trim();
      if (cur) continue;

      const id = await inp.getAttribute("id");
      const nameAttr = (await inp.getAttribute("name")) || "";
      const placeholder = (await inp.getAttribute("placeholder")) || "";
      const aria = (await inp.getAttribute("aria-label")) || "";
      const lblText = id
        ? await extPage.locator(`label[for="${id}"]`).first().innerText().catch(() => "")
        : "";
      const hint = `${lblText} ${nameAttr} ${placeholder} ${aria}`.toLowerCase();

      if (/first.?name|given.?name/i.test(hint)) {
        await inp.fill(firstName).catch(() => {});
      } else if (/last.?name|family.?name|surname/i.test(hint)) {
        await inp.fill(lastName).catch(() => {});
      } else if (/full.?name|^name$|your name/i.test(hint)) {
        await inp.fill(fullName).catch(() => {});
      } else if (/e-?mail/i.test(hint) && emailVal) {
        await inp.fill(emailVal).catch(() => {});
      } else if (/phone|mobile|tel/i.test(hint) && phoneVal) {
        await inp.fill(phoneVal).catch(() => {});
      } else if (/linkedin/i.test(hint)) {
        await inp.fill("https://www.linkedin.com/in/sanjiivsingh/").catch(() => {});
      } else if (/github/i.test(hint)) {
        await inp.fill("https://github.com/sanjiivsingh").catch(() => {});
      } else if (/location|city|country/i.test(hint)) {
        await inp.fill("India").catch(() => {});
      } else if (screeningCtx?.candidateProfile && lblText.trim()) {
        const res = resolveCandidateAnswer(lblText, screeningCtx.candidateProfile, resumeProfile.rawText, "linkedin");
        if (res.resolved && res.value) {
          await inp.fill(res.value).catch(() => {});
        }
      }
    }

    // Check if any visible required field is still empty
    const hasMissingRequired = await extPage.evaluate(() => {
      const reqs = Array.from(document.querySelectorAll("input[required], select[required], textarea[required]"));
      return reqs.some((el) => {
        const htmlEl = el as HTMLInputElement;
        if (htmlEl.type === "hidden" || htmlEl.offsetParent === null) return false;
        if (htmlEl.type === "checkbox" || htmlEl.type === "radio") return false;
        return !htmlEl.value || !htmlEl.value.trim();
      });
    });

    if (hasMissingRequired) {
      return {
        status: "skipped_questionnaire",
        reason: `External form has unanswered required fields (${extPage.url()})`,
      };
    }

    const submitBtn = await firstVisible([
      extPage.getByRole("button", { name: /submit application|submit|apply now|send application/i }).first(),
      extPage.locator("button[type='submit'], input[type='submit']").first(),
    ]);
    if (!submitBtn) {
      return { status: "skipped_external", reason: `No submit button found on external form (${extPage.url()})` };
    }

    await submitBtn.click().catch(() => {});
    await extPage.waitForTimeout(3000);
    const afterText = (await extPage.locator("body").innerText().catch(() => "")).toLowerCase();
    if (/thank you|application (?:has been )?(?:received|submitted)|successfully applied|we received your application/i.test(afterText)) {
      return { status: "applied", reason: `Submitted on external portal (${extPage.url()})` };
    }

    return {
      status: "skipped_external",
      reason: `External submission unconfirmed (${extPage.url()})`,
    };
  } finally {
    await extPage.close().catch(() => {});
  }
}

async function applyLinkedInJob(
  page: Page,
  job: JobListing,
  resume: ResolvedResume,
  config: AppConfig,
  resumeProfile: ResumeProfile,
  screeningCtx?: ScreeningInteractionContext,
): Promise<{ status: JobOutcomeStatus; reason: string }> {
  await page.goto(job.url, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(2000);

  const alreadyApplied = await firstVisible([
    page.locator('.artdeco-inline-feedback:has-text("Applied")').first(),
    page.locator('.jobs-s-apply:has-text("Applied")').first(),
    page.getByRole("button", { name: /^applied$/i }).first(),
    page.getByText(/\b(applied(\s+(today|yesterday|\d+|on\s+))?|application\s+submitted|you\s+applied)\b/i).first(),
  ]);
  if (alreadyApplied) {
    return { status: "already_applied", reason: "Already applied on LinkedIn" };
  }

  // Extract full job description for India-remote eligibility & weighted JD evaluation
  const fullJd = (
    await page
      .locator(".jobs-description__content, .jobs-box__html-content, #job-details")
      .first()
      .innerText()
      .catch(() => "")
  ).trim();
  if (fullJd && (config.linkedinRemoteOnly || !/india/i.test(job.location))) {
    const jdEval = evaluateInternationalJd(
      { ...job, snippet: `${job.snippet}\n${fullJd}` },
      resumeProfile,
      config.experienceYears,
      config.jobFreshnessDays,
    );
    if (!jdEval.remoteEligibility.eligible) {
      return {
        status: "skipped_low_match",
        reason: `Location restriction: ${jdEval.remoteEligibility.reason}`,
      };
    }
    if (jdEval.recommendation === "SKIP") {
      return {
        status: "skipped_low_match",
        reason: jdEval.reason,
      };
    }
    if (screeningCtx?.mode === "semi" && screeningCtx.rl && !config.dryRun) {
      console.log("\n------------------------------------------------------------");
      console.log(`Semi-Auto Shortlist: ${job.title} @ ${job.company}`);
      console.log(`Country / Remote  : ${jdEval.remoteEligibility.country} (${jdEval.remoteEligibility.tier})`);
      console.log(`JD Match Score    : ${jdEval.score}/100 [${jdEval.recommendation}]`);
      console.log(`Matched Skills    : ${jdEval.matchedSkills.slice(0, 8).join(", ") || "N/A"}`);
      console.log(`Missing Skills    : ${jdEval.missingSkills.slice(0, 6).join(", ") || "None"}`);
      console.log(`URL               : ${job.url}`);
      console.log("------------------------------------------------------------");
      const approve = (await screeningCtx.rl.question("Approve & open Easy Apply? [Y/n]: ")).trim();
      if (/^n/i.test(approve)) {
        return { status: "skipped_low_match", reason: "Skipped by user in Semi-Auto review" };
      }
    }
  }

  const easyApplyBtn = await firstVisible([
    page.locator("button.jobs-apply-button:has-text('Easy Apply')"),
    page.getByRole("button", { name: /easy apply/i }),
  ]);

  if (!easyApplyBtn) {
    return applyExternalLinkedInJob(page, job, resume, config, resumeProfile, screeningCtx);
  }

  if (config.dryRun) {
    return {
      status: "dry_run_match",
      reason: "DRY_RUN enabled; LinkedIn Easy Apply button verified",
    };
  }

  await easyApplyBtn.click();
  await page.waitForTimeout(1500);

  for (let step = 0; step < 6; step++) {
    const fileInput = page.locator(".jobs-easy-apply-modal input[type='file'], [role='dialog'] input[type='file']").first();
    if (await fileInput.count()) {
      await fileInput.setInputFiles(resume.resumePath).catch(() => {});
      await page.waitForTimeout(600);
    }
    await fillLinkedInInputs(page, job, config, resumeProfile.rawText, screeningCtx);

    const submitBtn = await firstVisible([
      page.getByRole("button", { name: /submit application/i }),
    ]);
    if (submitBtn) {
      await submitBtn.click();
      await page.waitForTimeout(2500);
      const sent = await firstVisible([
        page.getByText(/application was sent|application sent/i).first(),
      ]);
      if (sent) {
        await dismissEasyApplyModal(page);
        return { status: "applied", reason: "Submitted via LinkedIn Easy Apply" };
      }
    }

    const reviewBtn = await firstVisible([
      page.getByRole("button", { name: /review/i }),
    ]);
    if (reviewBtn) {
      await reviewBtn.click();
      await page.waitForTimeout(1200);
      continue;
    }

    const nextBtn = await firstVisible([
      page.getByRole("button", { name: /^next$/i }),
      page.getByRole("button", { name: /continue to next step/i }),
    ]);
    if (nextBtn) {
      await nextBtn.click();
      await page.waitForTimeout(1200);
      const errorMsg = await firstVisible([
        page.locator(".artdeco-inline-feedback--error"),
      ]);
      if (errorMsg) {
        await dismissEasyApplyModal(page);
        return {
          status: "skipped_questionnaire",
          reason: "Requires custom screening answers on LinkedIn",
        };
      }
      continue;
    }

    break;
  }

  await dismissEasyApplyModal(page);
  return {
    status: "skipped_questionnaire",
    reason: "Could not complete multi-step Easy Apply modal",
  };
}

export async function runLinkedInAutomation(
  resume: ResolvedResume,
  profile: ResumeProfile,
  config: AppConfig,
  screeningCtx?: ScreeningInteractionContext,
): Promise<void> {
  const profileDir = getLinkedInProfileDir(config.stateDir);
  let context: BrowserContext | undefined;

  const launchOpts = {
    headless: config.headless,
    args: !config.headless && config.minimized ? MINIMIZED_BROWSER_ARGS : [],
    viewport: { width: 1440, height: 1000 },
    ...getOptionalGeolocationOption(),
  };

  for (const lockName of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    try {
      rmSync(path.join(profileDir, lockName), { force: true });
    } catch {
      // ignore if locked or missing
    }
  }

  try {
    try {
      context = await getChromium().launchPersistentContext(profileDir, launchOpts);
    } catch (launchErr) {
      const msg = launchErr instanceof Error ? launchErr.message : String(launchErr);
      if (/ProcessSingleton|SingletonLock|Permission denied|Target page, context or browser has been closed|SIGTRAP|pickle/i.test(msg)) {
        const fallbackDir = path.join(os.tmpdir(), "carauto-linkedin-profile");
        logWarn(`LinkedIn profile lock/browser crash issue; retrying with ${fallbackDir}`);
        context = await getChromium().launchPersistentContext(fallbackDir, {
          ...launchOpts,
          args: [],
        });
      } else {
        throw launchErr;
      }
    }
    await grantAutomationGeolocation(context, ["https://www.linkedin.com"]);

    const page = context.pages()[0] ?? (await context.newPage());
    page.setDefaultTimeout(15000);

    if (!config.headless && config.minimized) {
      await minimizeBrowserWindow(context, page);
    }

    const loggedIn = await ensureLinkedInLoggedIn(page);
    if (!loggedIn) {
      return;
    }

    if (config.resumeUpdateEnabled) {
      await syncLinkedInResume(page, resume, config);
    }

    if (!config.autoApplyEnabled) {
      return;
    }

    const today = getLocalDateString();
    const store = await loadAppliedJobs(config.stateDir);
    const appliedToday = Object.values(store.jobs).filter(
      (j) => j.date === today && j.jobId.startsWith("li:") && j.status === "applied",
    ).length;

    const remainingCap = Math.max(0, config.linkedinMaxAppliesPerDay - appliedToday);
    if (remainingCap === 0) {
      log(`LinkedIn daily cap (${config.linkedinMaxAppliesPerDay}) already reached for ${today}.`);
      return;
    }

    const searchLocations =
      config.linkedinLocations && config.linkedinLocations.length > 0
        ? config.linkedinLocations
        : [config.linkedinLocation];

    const discovered = new Map<string, JobListing>();
    for (const loc of searchLocations.slice(0, 10)) {
      for (const keyword of config.jobKeywords.slice(0, 4)) {
        const url = buildLinkedInSearchUrl(keyword, config, loc);
        log(`LinkedIn searching (${loc}${config.linkedinRemoteOnly ? ", Remote f_WT=2" : ""}, past 7d${config.linkedinEasyApplyOnly ? ", Easy Apply" : ", Easy + External Apply"}): "${keyword}"`);
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
        await page.waitForTimeout(2500);
        await page.evaluate(() => {
          const list = document.querySelector(".jobs-search-results-list, .scaffold-layout__list");
          if (list) list.scrollBy(0, 1800);
          else window.scrollBy(0, 1800);
        });
        await page.waitForTimeout(1200);

        const cards = await extractLinkedInCards(page);
        log(`LinkedIn [${loc}] found ${cards.length} unapplied job cards for "${keyword}".`);
        for (const card of cards) {
          if (!discovered.has(card.jobId)) {
            discovered.set(card.jobId, card);
          }
        }
        await humanDelay(1000, 1800);
      }
    }

    if (!config.dryRun && discovered.size > 0) {
      await recordMarketTrends(config.stateDir, Array.from(discovered.values()), today).catch(
        () => {},
      );
    }

    const candidates = Array.from(discovered.values())
      .filter((job) => !store.jobs[job.jobId])
      .map((job) => ({
        job,
        match: scoreJobMatch(job, profile, {
          experienceYears: config.experienceYears,
          minMatchScore: config.minMatchScore,
          jobFreshnessDays: config.jobFreshnessDays,
          preferredLocations: config.jobLocations,
        }),
      }))
      .filter((item) => item.match.eligible)
      .sort((a, b) => b.match.score - a.match.score);

    log(`LinkedIn eligible matches: ${candidates.length} (cap: ${remainingCap}).`);

    let count = 0;
    for (const { job, match } of candidates) {
      if (count >= remainingCap) break;

      log(`LinkedIn [${match.score}/100] "${job.title}" @ ${job.company}`);
      const outcome = await applyLinkedInJob(page, job, resume, config, profile, screeningCtx);
      log(`LinkedIn outcome: ${outcome.status} — ${outcome.reason}`);

      if (outcome.status === "applied" || outcome.status === "dry_run_match") {
        count++;
      }

      if (!config.dryRun) {
        await saveAppliedJob(config.stateDir, {
          jobId: job.jobId,
          title: job.title,
          company: job.company,
          location: job.location,
          url: job.url,
          score: match.score,
          matchedSkills: match.matchedSkills,
          missingSkills: match.missingSkills,
          improvementTip: match.improvementTip,
          status: outcome.status,
          reason: outcome.reason,
          timestamp: new Date().toISOString(),
          date: today,
        });
      }

      await humanDelay(2000, 4000);
    }
  } finally {
    await context?.close().catch(() => {});
  }
}
