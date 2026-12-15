import type readline from "node:readline/promises";
import type { BrowserContext, Page } from "playwright";
import { recordUnansweredQuestion } from "./application/unanswered-store.js";
import { checkSecurityChallenge, firstVisible, humanDelay } from "./browser.js";
import type { AppConfig } from "./config.js";
import { scoreJobMatch, type JobListing } from "./job-matcher.js";
import { log, logWarn } from "./logger.js";
import { promptSemiQuestion } from "./modes/semi/question-interaction.js";
import { matchBestOption, resolveCandidateAnswer } from "./profile/answer-resolver.js";
import type { ProfileManager } from "./profile/profile-manager.js";
import type { CandidateProfile } from "./profile/profile-schema.js";
import type { ResumeProfile } from "./resume-parser.js";

export interface ScreeningInteractionContext {
  mode: "semi" | "full";
  candidateProfile: CandidateProfile;
  profileManager?: ProfileManager;
  rl?: readline.Interface;
}
import {
  countAppliedToday,
  getLocalDateString,
  loadAppliedJobs,
  saveAppliedJob,
  type JobOutcomeStatus,
} from "./state.js";
import { recordMarketTrends } from "./trends.js";

export interface ApplySummary {
  searched: number;
  eligible: number;
  applied: number;
  skippedExternal: number;
  skippedQuestionnaire: number;
  skippedLowMatch: number;
  alreadyApplied: number;
  failed: number;
  dryRun: boolean;
}

function buildSearchUrl(keyword: string, config: AppConfig): string {
  const slug = keyword
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const params = new URLSearchParams({
    k: keyword,
    experience: String(config.experienceYears),
    jobAge: String(config.jobFreshnessDays),
  });

  if (config.jobLocations.length > 0) {
    params.set("l", config.jobLocations.join(", "));
  }

  return `https://www.naukri.com/${slug}-jobs?${params.toString()}`;
}

async function extractJobCards(page: Page): Promise<JobListing[]> {
  return page.evaluate(() => {
    const cards = Array.from(
      document.querySelectorAll(
        "div.srp-jobtuple-wrapper, article.jobTuple, [data-job-id]",
      ),
    );

    const results: JobListing[] = [];
    for (const card of cards) {
      const titleLink = card.querySelector("a.title, h2 a") as HTMLAnchorElement | null;
      const url = titleLink?.href?.trim() ?? "";
      const title = titleLink?.textContent?.trim() ?? "";
      if (!url || !title) continue;

      const dataJobId = card.getAttribute("data-job-id")?.trim();
      const urlMatch = url.match(/-(\d{6,})(?:\?|$)/);
      const jobId = dataJobId || urlMatch?.[1] || url;

      const company =
        (card.querySelector("a.comp-name, .comp-name") as HTMLElement | null)
          ?.textContent?.trim() ?? "Unknown Company";

      const experienceText =
        (card.querySelector(".expwdth, [class*='exp']") as HTMLElement | null)
          ?.textContent?.trim() ?? "";

      const location =
        (card.querySelector(".locWdth, [class*='loc']") as HTMLElement | null)
          ?.textContent?.trim() ?? "";

      const postedAgeText =
        (card.querySelector(".job-post-day, [class*='job-post-day']") as HTMLElement | null)
          ?.textContent?.trim() ?? "";

      const snippet = (card as HTMLElement).innerText?.replace(/\s+/g, " ").trim() ?? "";

      results.push({
        jobId,
        title,
        company,
        experienceText,
        location,
        postedAgeText,
        snippet,
        url,
      });
    }
    return results;
  });
}

function detectQualificationFromResume(profile: ResumeProfile): string | null {
  const match = profile.rawText.match(
    /\b(B\.?Tech|M\.?Tech|B\.?E\.?|M\.?E\.?|BCA|MCA|B\.?Sc|M\.?Sc|MBA|Bachelor(?:'s)?|Master(?:'s)?)\b/i,
  );
  return match ? match[1] : null;
}

function resolveScreeningAnswer(
  questionText: string,
  profile: ResumeProfile,
  config: AppConfig,
): string | null {
  const q = questionText.toLowerCase();

  if (/current\s*(?:ctc|salary|package).*expected|expected.*current\s*(?:ctc|salary|package)/i.test(q)) {
    if (config.currentCtc && config.expectedCtc) {
      return `Current CTC: ${config.currentCtc}, Expected CTC: ${config.expectedCtc}`;
    }
    if (config.expectedCtc) return config.expectedCtc;
    if (config.currentCtc) return config.currentCtc;
    return null;
  }

  if (/expected\s*(?:ctc|salary|package|compensation)/i.test(q)) {
    return config.expectedCtc || null;
  }

  if (/current\s*(?:ctc|salary|package|compensation)/i.test(q)) {
    return config.currentCtc || null;
  }

  if (/total\s*(?:work\s*)?experience/i.test(q)) {
    return String(config.totalExperienceYears);
  }

  if (/experience|how many years|yrs|years of/i.test(q)) {
    const topicMatch = q.match(/(?:experience|exp)\s+(?:do you have\s+)?(?:in|with|on)\s+([a-z0-9 .+#/-]{2,35})/i);
    if (topicMatch) {
      const topic = topicMatch[1].replace(/[?.,!]+$/, "").trim();
      const isGeneric = /^(?:total|relevant|overall|it|software|cloud|devops|devsecops|work)$/i.test(topic);
      if (!isGeneric && !profile.rawText.toLowerCase().includes(topic)) {
        return null;
      }
    }
    return String(config.experienceYears);
  }

  if (/notice\s*period|how soon|join/i.test(q)) {
    return String(config.noticePeriodDays);
  }

  if (/current\s*location|where.*located|reside|city/i.test(q)) {
    return config.currentLocation || config.jobLocations[0] || null;
  }

  if (/qualification|highest\s*degree|education/i.test(q)) {
    return config.highestQualification || detectQualificationFromResume(profile);
  }

  return null;
}

function optionMatchesYears(optionText: string, years: number): boolean {
  const t = optionText.toLowerCase().trim();
  const lt = t.match(/<\s*(\d+)/);
  if (lt) return years < Number(lt[1]);
  const gt = t.match(/>\s*(\d+)|(\d+)\s*\+/);
  if (gt) return years >= Number(gt[1] || gt[2]);
  const range = t.match(/(\d+)\s*[-–to]+\s*(\d+)/);
  if (range) return years >= Number(range[1]) && years <= Number(range[2]);
  const exact = t.match(/^(\d+)\s*(?:yrs?|years?)?$/);
  if (exact) return years === Number(exact[1]);
  return false;
}

interface ScreeningResult {
  filled: boolean;
  unansweredQuestion?: string;
  availableOptions?: string[];
}

async function tryFillNaukriScreening(
  jobPage: Page,
  profile: ResumeProfile,
  config: AppConfig,
  job?: JobListing,
  screeningCtx?: ScreeningInteractionContext,
): Promise<ScreeningResult> {
  const deadline = Date.now() + 18000;

  for (let step = 0; step < 6 && Date.now() < deadline; step++) {
    const drawer = await firstVisible([
      jobPage.locator(".chatbot_Drawer, [class*='chatbot']"),
      jobPage.locator(".apply-questionnaire, [class*='questionnaire']"),
      jobPage.locator("div[role='dialog']"),
    ]);

    if (!drawer) {
      return { filled: true };
    }

    const drawerText = (await drawer.innerText().catch(() => "")).slice(0, 3000);
    if (/successfully applied|application submitted|you have applied/i.test(drawerText)) {
      return { filled: true };
    }

    const botBubbles = drawer.locator(".botMsg, [class*='botMsg'], [class*='botItem']");
    const bubbleCount = await botBubbles.count().catch(() => 0);
    const questionText = (
      bubbleCount > 0
        ? (await botBubbles.nth(bubbleCount - 1).innerText().catch(() => "")) || drawerText
        : drawerText
    )
      .replace(/\s+/g, " ")
      .trim();

    const inputEl = await firstVisible([
      drawer.locator(
        "input[type='text']:not([disabled]), input[type='number']:not([disabled]), textarea:not([disabled]), [contenteditable='true']",
      ),
    ]);

    const optionLocators = drawer.locator("label, input[type='radio'], input[type='checkbox']");
    const optionTexts = (
      await drawer
        .locator("label")
        .allInnerTexts()
        .catch(() => [])
    )
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);

    let answered = false;

    if (inputEl) {
      const tagName = await inputEl.evaluate((el) => el.tagName.toLowerCase()).catch(() => "input");
      const currentVal =
        tagName === "input" || tagName === "textarea"
          ? (await inputEl.inputValue().catch(() => "")).trim()
          : (await inputEl.innerText().catch(() => "")).trim();

      if (!currentVal) {
        const smartRes = screeningCtx
          ? resolveCandidateAnswer(
              questionText,
              screeningCtx.candidateProfile,
              profile.rawText,
              "naukri",
            )
          : null;
        let answer = smartRes?.resolved ? smartRes.value : resolveScreeningAnswer(questionText, profile, config);
        if (!answer && screeningCtx?.mode === "semi" && screeningCtx.rl && screeningCtx.profileManager && job) {
          const semi = await promptSemiQuestion(
            screeningCtx.rl,
            job.title,
            job.company,
            questionText,
            optionTexts.slice(0, 10),
            smartRes?.reason ?? "No verified profile answer",
            screeningCtx.candidateProfile,
            screeningCtx.profileManager,
            "naukri",
          );
          if (semi.action === "answered" && semi.answer) {
            answer = semi.answer;
          }
        }
        if (!answer) {
          if (job && !config.dryRun) {
            await recordUnansweredQuestion(config.stateDir, {
              question: questionText,
              options: optionTexts.slice(0, 10),
              platform: "naukri",
              jobTitle: job.title,
              company: job.company,
              reason: smartRes?.reason ?? "No verified profile answer",
            }).catch(() => {});
          }
          return {
            filled: false,
            unansweredQuestion: questionText.slice(0, 220),
            availableOptions: optionTexts.slice(0, 10),
          };
        }
        await inputEl.click().catch(() => {});
        await inputEl.fill(answer);
        answered = true;
      } else {
        answered = true;
      }
    } else if (/notice\s*period|how soon|join/i.test(questionText)) {
      const targetRegex =
        config.noticePeriodDays === 0
          ? /available\s*now|immediate/i
          : config.noticePeriodDays <= 7
            ? /1\s*week|7\s*days|available\s*now|immediate/i
            : config.noticePeriodDays <= 15
              ? /2\s*weeks|15\s*days/i
              : config.noticePeriodDays <= 30
                ? /1\s*month|30\s*days/i
                : config.noticePeriodDays <= 60
                  ? /2\s*months|60\s*days/i
                  : /3\s*months|90\s*days/i;

      const opt = drawer
        .locator("label, button, span")
        .filter({ hasText: targetRegex })
        .first();
      if (await opt.isVisible().catch(() => false)) {
        await opt.click().catch(() => {});
        answered = true;
      }
    } else if (/serving\s*notice/i.test(questionText)) {
      const ans = config.noticePeriodDays > 0 ? "Yes" : "No";
      const opt = drawer.locator(`label:has-text('${ans}'), button:has-text('${ans}')`).first();
      if (await opt.isVisible().catch(() => false)) {
        await opt.click().catch(() => {});
        answered = true;
      }
    } else if (/holding.*offer|offer in hand/i.test(questionText)) {
      const ans = config.holdingOffer ? "Yes" : "No";
      const opt = drawer.locator(`label:has-text('${ans}'), button:has-text('${ans}')`).first();
      if (await opt.isVisible().catch(() => false)) {
        await opt.click().catch(() => {});
        answered = true;
      }
    } else if (/willing to relocate|relocate|living in|comfortable working from|work from office/i.test(questionText)) {
      const ans = config.willingToRelocate ? "Yes" : "No";
      const opt = drawer.locator(`label:has-text('${ans}'), button:has-text('${ans}')`).first();
      if (await opt.isVisible().catch(() => false)) {
        await opt.click().catch(() => {});
        answered = true;
      }
    } else if (/bachelor|master|degree|graduation|qualification/i.test(questionText)) {
      const hasDeg = Boolean(config.highestQualification || detectQualificationFromResume(profile));
      if (hasDeg) {
        const opt = drawer.locator("label:has-text('Yes'), button:has-text('Yes')").first();
        if (await opt.isVisible().catch(() => false)) {
          await opt.click().catch(() => {});
          answered = true;
        }
      }
    } else if (/experience|how many years|yrs/i.test(questionText) && optionTexts.length > 0) {
      const topicMatch = questionText
        .toLowerCase()
        .match(/(?:experience|exp)\s+(?:do you have\s+)?(?:in|with|on)\s+([a-z0-9 .+#/-]{2,35})/i);
      const topic = topicMatch?.[1]?.replace(/[?.,!]+$/, "").trim();
      const isGeneric = !topic || /^(?:total|relevant|overall|it|software|cloud|devops|devsecops|work)$/i.test(topic);
      if (isGeneric || profile.rawText.toLowerCase().includes(topic)) {
        const matchedIdx = optionTexts.findIndex((opt) =>
          optionMatchesYears(opt, config.experienceYears),
        );
        if (matchedIdx >= 0) {
          await drawer.locator("label").nth(matchedIdx).click().catch(() => {});
          answered = true;
        }
      }
    } else if (/do you have|are you|experience in|worked on/i.test(questionText)) {
      const hasMatchingSkill = profile.skills.some((s) =>
        questionText.toLowerCase().includes(s),
      );
      if (hasMatchingSkill) {
        const yesOption = await firstVisible([
          drawer.locator("label:has-text('Yes'), button:has-text('Yes')"),
        ]);
        if (yesOption) {
          await yesOption.click().catch(() => {});
          answered = true;
        }
      }
    } else if ((await drawer.locator("input[type='checkbox']").count().catch(() => 0)) > 0) {
      // Check matching skill/location checkboxes
      for (let i = 0; i < optionTexts.length; i++) {
        const optLower = optionTexts[i].toLowerCase();
        const matches =
          profile.skills.some((s) => optLower.includes(s)) ||
          config.jobLocations.some((l) => optLower.includes(l.toLowerCase())) ||
          /i agree|confirm/i.test(optLower);
        if (matches) {
          await drawer.locator("label").nth(i).click().catch(() => {});
          answered = true;
        }
      }
    }

    void optionLocators;

    if (!answered && screeningCtx && optionTexts.length > 0) {
      const smartOpt = resolveCandidateAnswer(
        questionText,
        screeningCtx.candidateProfile,
        profile.rawText,
        "naukri",
      );
      let desired = smartOpt.resolved ? smartOpt.value : null;
      if (!desired && screeningCtx.mode === "semi" && screeningCtx.rl && screeningCtx.profileManager && job) {
        const semi = await promptSemiQuestion(
          screeningCtx.rl,
          job.title,
          job.company,
          questionText,
          optionTexts.slice(0, 10),
          smartOpt.reason,
          screeningCtx.candidateProfile,
          screeningCtx.profileManager,
          "naukri",
        );
        if (semi.action === "answered" && semi.answer) {
          desired = semi.answer;
        }
      }
      if (desired) {
        const matchedOpt = matchBestOption(desired, optionTexts, questionText);
        if (matchedOpt) {
          const idx = optionTexts.indexOf(matchedOpt);
          if (idx >= 0) {
            await drawer.locator("label").nth(idx).click().catch(() => {});
            answered = true;
          }
        }
      }
    }

    if (!answered) {
      if (job && !config.dryRun) {
        await recordUnansweredQuestion(config.stateDir, {
          question: questionText,
          options: optionTexts.slice(0, 10),
          platform: "naukri",
          jobTitle: job.title,
          company: job.company,
          reason: "No matching profile answer or option",
        }).catch(() => {});
      }
      return {
        filled: false,
        unansweredQuestion: questionText.slice(0, 220),
        availableOptions: optionTexts.slice(0, 10),
      };
    }

    const submitOrNext = await firstVisible([
      drawer.locator(
        "button:has-text('Save'):not([disabled]), button:has-text('Submit'):not([disabled]), button:has-text('Next'):not([disabled]), div.sendMsg, button.sendMsg",
      ),
    ]);
    if (!submitOrNext) {
      return {
        filled: false,
        unansweredQuestion: questionText.slice(0, 220),
        availableOptions: optionTexts.slice(0, 10),
      };
    }

    await submitOrNext.click({ timeout: 3000 }).catch(() => {});
    await jobPage.waitForTimeout(1500);

    const bodyAfter = (
      await jobPage.locator("body").innerText().catch(() => "")
    ).slice(0, 8000);
    if (/successfully applied|you have applied|application submitted/i.test(bodyAfter)) {
      return { filled: true };
    }
  }

  return {
    filled: false,
    unansweredQuestion: "Multi-step screening exceeded timeout",
  };
}

async function processSingleJob(
  context: BrowserContext,
  job: JobListing,
  profile: ResumeProfile,
  config: AppConfig,
  screeningCtx?: ScreeningInteractionContext,
): Promise<{
  status: JobOutcomeStatus;
  reason: string;
  unansweredQuestion?: string;
  availableOptions?: string[];
}> {
  const jobPage = await context.newPage();
  jobPage.setDefaultTimeout(15000);

  try {
    await jobPage.goto(job.url, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await jobPage.waitForTimeout(1800);
    await checkSecurityChallenge(jobPage);

    const alreadyAppliedBtn = await firstVisible([
      jobPage.locator("button:has-text('Applied')"),
      jobPage.locator("span.already-applied, .applied-status, [class*='already-applied'], [class*='appliedStatus']"),
    ]);
    if (alreadyAppliedBtn) {
      return { status: "already_applied", reason: "Already applied on Naukri" };
    }

    const externalBtn = await firstVisible([
      jobPage.locator("button:has-text('Apply on company site')"),
      jobPage.locator("a:has-text('Apply on company site')"),
      jobPage.locator("button:has-text('Company site')"),
    ]);
    if (externalBtn) {
      return {
        status: "skipped_external",
        reason: "External company site application",
      };
    }

    const applyBtn = await firstVisible([
      jobPage.locator("button#apply-button"),
      jobPage.locator("button.apply-button"),
      jobPage.getByRole("button", { name: /^Apply$/i }),
    ]);

    if (!applyBtn) {
      return {
        status: "failed",
        reason: "Direct Apply button not found on job page",
      };
    }

    if (config.dryRun) {
      return {
        status: "dry_run_match",
        reason: "DRY_RUN enabled; Apply button verified without submitting",
      };
    }

    await applyBtn.scrollIntoViewIfNeeded();
    const applyRespPromise = jobPage
      .waitForResponse(
        (r) => r.url().includes("apply-workflow") && r.request().method() === "POST",
        { timeout: 8000 },
      )
      .catch(() => null);

    await applyBtn.click();
    const applyResp = await applyRespPromise;
    await jobPage.waitForTimeout(2000);
    await checkSecurityChallenge(jobPage);

    // Check for multi-step chatbot / questionnaire drawer and try auto-filling from resume
    const questionnaire = await firstVisible([
      jobPage.locator(".chatbot_Drawer, [class*='chatbot']"),
      jobPage.locator(".apply-questionnaire, [class*='questionnaire']"),
    ]);

    if (questionnaire) {
      const screening = await tryFillNaukriScreening(jobPage, profile, config, job, screeningCtx);
      if (!screening.filled) {
        return {
          status: "skipped_questionnaire",
          reason: "Requires custom screening answers not in resume",
          unansweredQuestion: screening.unansweredQuestion,
          availableOptions: screening.availableOptions,
        };
      }
      return { status: "applied", reason: "Application submitted after screening answers" };
    }

    // Poll briefly for Naukri's async UI confirmation (toast, badge, or replaced Apply button)
    let appliedIndicator = null;
    let bodyText = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      bodyText = (
        await jobPage
          .locator("body")
          .innerText()
          .catch(() => "")
      ).slice(0, 8000);

      appliedIndicator = await firstVisible([
        jobPage.locator("button:has-text('Applied')"),
        jobPage.locator("span.already-applied, .applied-status, [class*='already-applied'], [class*='appliedStatus']"),
        jobPage.getByText(/successfully applied|you have applied|application submitted|applied just now|applied today/i).first(),
      ]);

      if (
        appliedIndicator ||
        /successfully applied|you have applied|application submitted|applied just now/i.test(bodyText)
      ) {
        return { status: "applied", reason: "UI confirmation verified on Naukri" };
      }

      if (applyResp?.status() === 200) {
        const applyStillVisible = await applyBtn.isVisible().catch(() => false);
        if (!applyStillVisible) {
          return {
            status: "applied",
            reason: "Confirmed on Naukri (Apply button replaced after HTTP 200)",
          };
        }
      }
      await jobPage.waitForTimeout(1000);
    }

    if (applyResp?.status() === 200) {
      return {
        status: "verification_pending",
        reason:
          "Apply request returned HTTP 200 but visible UI confirmation was not detected; not retrying to prevent duplicate submission",
      };
    }

    return {
      status: "failed",
      reason: "Clicked Apply but confirmation was not detected",
    };
  } finally {
    await jobPage.close().catch(() => {});
  }
}

export async function runAutoApply(
  context: BrowserContext,
  page: Page,
  profile: ResumeProfile,
  config: AppConfig,
  screeningCtx?: ScreeningInteractionContext,
): Promise<ApplySummary> {
  const today = getLocalDateString();
  const store = await loadAppliedJobs(config.stateDir);
  const alreadyAppliedToday = countAppliedToday(store, today);
  const remainingCap = Math.max(0, config.maxAppliesPerDay - alreadyAppliedToday);

  const summary: ApplySummary = {
    searched: 0,
    eligible: 0,
    applied: 0,
    skippedExternal: 0,
    skippedQuestionnaire: 0,
    skippedLowMatch: 0,
    alreadyApplied: 0,
    failed: 0,
    dryRun: config.dryRun,
  };

  if (remainingCap === 0) {
    log(`Daily application cap (${config.maxAppliesPerDay}) already reached for ${today}.`);
    return summary;
  }

  log(
    `Starting job search (${config.dryRun ? "DRY_RUN" : "LIVE"}) — remaining daily cap: ${remainingCap}, ` +
      `detected resume skills: ${profile.skills.slice(0, 12).join(", ")}${profile.skills.length > 12 ? "..." : ""}`,
  );

  const discovered = new Map<string, JobListing>();

  for (const keyword of config.jobKeywords) {
    const searchUrl = buildSearchUrl(keyword, config);
    log(`Searching: "${keyword}" -> ${searchUrl}`);

    await page.goto(searchUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2500);
    await checkSecurityChallenge(page);

    const cards = await extractJobCards(page);
    log(`Found ${cards.length} job cards for "${keyword}".`);

    for (const card of cards) {
      if (!discovered.has(card.jobId)) {
        discovered.set(card.jobId, card);
      }
    }

    await humanDelay(1000, 2000);
  }

  summary.searched = discovered.size;

  if (!config.dryRun && discovered.size > 0) {
    await recordMarketTrends(config.stateDir, Array.from(discovered.values()), today).catch(
      () => {},
    );
  }

  const scoredCandidates: Array<{
    job: JobListing;
    score: number;
    matchedSkills: string[];
    missingSkills: string[];
    improvementTip: string;
    reason: string;
  }> = [];

  for (const job of discovered.values()) {
    if (store.jobs[job.jobId]) {
      continue;
    }

    const match = scoreJobMatch(job, profile, {
      experienceYears: config.experienceYears,
      minMatchScore: config.minMatchScore,
      jobFreshnessDays: config.jobFreshnessDays,
      preferredLocations: config.jobLocations,
    });

    if (!match.eligible) {
      summary.skippedLowMatch++;
      continue;
    }

    scoredCandidates.push({
      job,
      score: match.score,
      matchedSkills: match.matchedSkills,
      missingSkills: match.missingSkills,
      improvementTip: match.improvementTip,
      reason: match.reason,
    });
  }

  scoredCandidates.sort((a, b) => b.score - a.score);
  summary.eligible = scoredCandidates.length;
  log(`Eligible new jobs matching resume: ${scoredCandidates.length} (from ${discovered.size} unique).`);

  let dryRunMatched = 0;

  for (const candidate of scoredCandidates) {
    if (summary.applied >= remainingCap || (config.dryRun && dryRunMatched >= remainingCap)) {
      log(`Reached daily cap (${config.maxAppliesPerDay}). Stopping job applications.`);
      break;
    }

    const { job, score, matchedSkills, missingSkills, improvementTip } = candidate;
    log(
      `Inspecting [${score}/100] "${job.title}" @ ${job.company} (${job.location || "N/A"}) — skills: ${matchedSkills.join(", ")}`,
    );

    try {
      const outcome = await processSingleJob(context, job, profile, config, screeningCtx);

      if (outcome.status === "applied") summary.applied++;
      else if (outcome.status === "dry_run_match") dryRunMatched++;
      else if (outcome.status === "skipped_external") summary.skippedExternal++;
      else if (outcome.status === "skipped_questionnaire") summary.skippedQuestionnaire++;
      else if (outcome.status === "already_applied") summary.alreadyApplied++;
      else if (outcome.status === "failed") summary.failed++;

      log(`Outcome for "${job.title}": ${outcome.status} — ${outcome.reason}`);

      if (!config.dryRun) {
        await saveAppliedJob(config.stateDir, {
          jobId: job.jobId,
          title: job.title,
          company: job.company,
          location: job.location,
          url: job.url,
          score,
          matchedSkills,
          missingSkills,
          improvementTip,
          status: outcome.status,
          reason: outcome.reason,
          unansweredQuestion: outcome.unansweredQuestion,
          availableOptions: outcome.availableOptions,
          timestamp: new Date().toISOString(),
          date: today,
        });
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/security or access challenge/i.test(msg)) {
        throw error;
      }
      summary.failed++;
      logWarn(`Failed on "${job.title}": ${msg}`);
    }

    await humanDelay(2000, 4000);
  }

  return summary;
}
