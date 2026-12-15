import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  loadUnansweredQuestions,
  recordUnansweredQuestion,
  removeUnansweredQuestion,
} from "../src/application/unanswered-store.js";
import {
  matchBestOption,
  normalizeQuestionKey,
  resolveCandidateAnswer,
} from "../src/profile/answer-resolver.js";
import { createEmptyProfile, makeField } from "../src/profile/profile-schema.js";

test("resolveCandidateAnswer uses smart screeningDefaults and respects user overrides", () => {
  const profile = createEmptyProfile();
  const resumeText = "SANJEEV SINGH\nDevSecOps Engineer\nAzure, Kubernetes, Terraform";

  const wfo = resolveCandidateAnswer(
    "Are you comfortable working from office (WFO) 5 days a week?",
    profile,
    resumeText,
  );
  assert.equal(wfo.resolved, true);
  assert.equal(wfo.value, "Yes");
  assert.equal(wfo.provenance, "INFERRED");

  const shifts = resolveCandidateAnswer(
    "Are you flexible with 24x7 rotational shifts?",
    profile,
    resumeText,
  );
  assert.equal(shifts.resolved, true);
  assert.equal(shifts.value, "Yes");

  const sponsor = resolveCandidateAnswer(
    "Do you now or in the future require visa sponsorship?",
    profile,
    resumeText,
  );
  assert.equal(sponsor.resolved, true);
  assert.equal(sponsor.value, "No");

  // User overrides rotational shifts to false
  profile.screeningDefaults.willingForShifts = false;
  const shiftsOverride = resolveCandidateAnswer(
    "Are you willing to work in night shifts?",
    profile,
    resumeText,
  );
  assert.equal(shiftsOverride.resolved, true);
  assert.equal(shiftsOverride.value, "No");

  const salutation = resolveCandidateAnswer("Salutation", profile, resumeText);
  assert.equal(salutation.resolved, true);
  assert.equal(salutation.value, "Mr.");

  profile.relevantExperienceYears = makeField(5, "CONFIRMED", 1);
  const onPremK8s = resolveCandidateAnswer(
    "How many years of experience do you have in On-prem Kubernetes?",
    profile,
    resumeText,
  );
  assert.equal(onPremK8s.resolved, true);
  assert.equal(onPremK8s.value, "5");

  const workedK8s = resolveCandidateAnswer(
    "Have you worked on On-prem Kubernetes ?",
    profile,
    resumeText,
  );
  assert.equal(workedK8s.resolved, true);
  assert.equal(workedK8s.value, "Yes");

  const cicdExp = resolveCandidateAnswer(
    "How many years of experience do you have in Ci Cd Pipeline?",
    profile,
    "DevSecOps Engineer | CI/CD | GitHub Actions | Trivy",
  );
  assert.equal(cicdExp.resolved, true);
  assert.equal(cicdExp.value, "5");

  profile.expectedCtc = makeField("25 LPA", "CONFIRMED", 1);
  const ctcInr = resolveCandidateAnswer(
    "What is your expected annual CTC in INR ?",
    profile,
    resumeText,
  );
  assert.equal(ctcInr.resolved, true);
  assert.equal(ctcInr.value, "2500000");

  const ctcLpa = resolveCandidateAnswer(
    "What is your expected CTC in Lacs per annum?",
    profile,
    resumeText,
  );
  assert.equal(ctcLpa.resolved, true);
  assert.equal(ctcLpa.value, "25");
});

test("resolveCandidateAnswer derives serving notice from confirmed notice period and reuses fuzzy remembered answers", () => {
  const profile = createEmptyProfile();
  profile.noticePeriodDays = makeField(0, "CONFIRMED", 1);

  const serving = resolveCandidateAnswer(
    "Are you currently serving notice period?",
    profile,
    "",
  );
  assert.equal(serving.resolved, true);
  assert.equal(serving.value, "No");

  const key = normalizeQuestionKey("Do you have valid Azure Solutions Architect certification?");
  profile.rememberedAnswers[key] = {
    questionKey: key,
    questionSample: "Do you have valid Azure Solutions Architect certification?",
    answer: "Yes",
    scope: "global",
    provenance: "CONFIRMED",
    updatedAt: new Date().toISOString(),
  };

  const fuzzy = resolveCandidateAnswer(
    "Do you hold valid Azure Solutions Architect certification",
    profile,
    "",
    "linkedin",
  );
  assert.equal(fuzzy.resolved, true);
  assert.equal(fuzzy.value, "Yes");
});

test("matchBestOption matches numeric ranges, notice periods, and Yes/No semantics", () => {
  const expOptions = ["No experience", "<3 years", "3-6 years", "6-7 years", ">8 years"];
  assert.equal(matchBestOption("5", expOptions, "How many years of experience?"), "3-6 years");
  assert.equal(matchBestOption("2", expOptions, "How many years of experience?"), "<3 years");
  assert.equal(matchBestOption("10", expOptions, "How many years of experience?"), ">8 years");

  const noticeOptions = ["Available now", "1 week", "2 weeks", "1 month"];
  assert.equal(
    matchBestOption("0", noticeOptions, "What is your Notice Period?"),
    "Available now",
  );

  const yesNoOptions = ["I agree", "No"];
  assert.equal(matchBestOption("Yes", yesNoOptions, "Do you consent?"), "I agree");
});

test("unanswered-store records, deduplicates, and removes answered questions", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "carauto-unanswered-"));
  try {
    await recordUnansweredQuestion(dir, {
      question: "How many years of exp in RSA Archer?",
      options: ["3", "5"],
      platform: "naukri",
      jobTitle: "Platform Engineer",
      company: "Acme",
      reason: "Skill not found in resume",
    });
    await recordUnansweredQuestion(dir, {
      question: "How many years of exp in RSA Archer?",
      options: ["3", "5"],
      platform: "naukri",
      jobTitle: "Platform Engineer",
      company: "Acme",
      reason: "Skill not found in resume",
    });

    const list = await loadUnansweredQuestions(dir);
    assert.equal(list.length, 1);

    await removeUnansweredQuestion(dir, list[0].questionKey);
    const after = await loadUnansweredQuestions(dir);
    assert.equal(after.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
