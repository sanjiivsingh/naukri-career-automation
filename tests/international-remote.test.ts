import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { evaluateRemoteEligibilityFromIndia } from "../src/discovery/remote-eligibility.js";
import { evaluateInternationalJd } from "../src/job-matcher.js";
import { buildLinkedInSearchUrl } from "../src/linkedin.js";
import { resolveCandidateAnswer } from "../src/profile/answer-resolver.js";
import { createEmptyProfile, makeField } from "../src/profile/profile-schema.js";
import { extractProfileFromText } from "../src/resume-parser.js";
import { buildRecruiterHeadline } from "../src/resume.js";

test("evaluateRemoteEligibilityFromIndia rejects US-only, clearance, and relocation jobs", () => {
  const usOnly = evaluateRemoteEligibilityFromIndia(
    "Must be a US citizen or Green Card holder. No visa sponsorship available.",
    "United States (Remote)",
  );
  assert.equal(usOnly.eligible, false);
  assert.equal(usOnly.tier, "rejected");

  const clearance = evaluateRemoteEligibilityFromIndia(
    "Active TS/SCI security clearance required. Remote in US.",
    "United States",
  );
  assert.equal(clearance.eligible, false);

  const relocate = evaluateRemoteEligibilityFromIndia(
    "Relocation required to Berlin after 3 months.",
    "Germany",
  );
  assert.equal(relocate.eligible, false);
});

test("evaluateRemoteEligibilityFromIndia accepts global remote / EOR / India remote", () => {
  const globalEor = evaluateRemoteEligibilityFromIndia(
    "100% Worldwide remote. Hiring globally via Deel Employer of Record (EOR). Async distributed team.",
    "United States (Remote)",
  );
  assert.equal(globalEor.eligible, true);
  assert.equal(globalEor.tier, "global_remote");

  const india = evaluateRemoteEligibilityFromIndia(
    "Remote across India.",
    "India",
  );
  assert.equal(india.eligible, true);
  assert.equal(india.tier, "india_local");
});

test("evaluateInternationalJd enforces hard location filter even on high technical match", () => {
  const resume = extractProfileFromText(
    "SANJEEV KUMAR SINGH\nAzure Cloud Platform Engineer | DevSecOps | Terraform | AKS | GitHub Actions | Checkov | Trivy",
  );
  const restrictedJob = evaluateInternationalJd(
    {
      jobId: "li:999",
      title: "Senior Azure DevSecOps Platform Engineer",
      company: "Defense Corp",
      experienceText: "5-10 years",
      location: "United States (Remote)",
      postedAgeText: "1 day ago",
      snippet:
        "Azure, Terraform, AKS, DevSecOps, GitHub Actions, Checkov, Trivy. Must be located in the United States and hold US citizenship.",
      url: "https://www.linkedin.com/jobs/view/999/",
    },
    resume,
    6,
  );
  assert.equal(restrictedJob.eligible, false);
  assert.equal(restrictedJob.recommendation, "SKIP");

  const globalJob = evaluateInternationalJd(
    {
      jobId: "li:1000",
      title: "Senior Azure DevSecOps Platform Engineer",
      company: "Global Cloud Co",
      experienceText: "5-10 years",
      location: "Worldwide (Remote)",
      postedAgeText: "1 day ago",
      snippet:
        "Worldwide remote via EOR. Stack: Azure, Terraform, AKS, DevSecOps, GitHub Actions, Checkov, Trivy, Kubernetes.",
      url: "https://www.linkedin.com/jobs/view/1000/",
    },
    resume,
    6,
  );
  assert.equal(globalJob.eligible, true);
  assert.equal(globalJob.recommendation, "APPLY");
  assert.ok(globalJob.score >= 70);
});

test("buildLinkedInSearchUrl adds f_WT=2 when linkedinRemoteOnly is true", () => {
  const config = loadConfig();
  config.linkedinRemoteOnly = true;
  config.linkedinEasyApplyOnly = false;
  const url = buildLinkedInSearchUrl("DevSecOps Engineer", config, "United Kingdom");
  assert.ok(url.includes("f_WT=2"));
  assert.ok(!url.includes("f_AL=true"));
  assert.ok(url.includes("location=United+Kingdom"));
  assert.ok(url.includes("sortBy=DD"));

  config.linkedinEasyApplyOnly = true;
  const easyOnlyUrl = buildLinkedInSearchUrl("DevSecOps Engineer", config, "United Kingdom");
  assert.ok(easyOnlyUrl.includes("f_AL=true"));
});

test("resolveCandidateAnswer never claims US/UK/EU work authorization for India-only profile", () => {
  const profile = createEmptyProfile();
  profile.authorizedCountries = makeField(["India"], "CONFIRMED", 1);
  profile.expectedHourlyRate = makeField("$20-30/hr", "CONFIRMED", 1);

  const usAuth = resolveCandidateAnswer(
    "Are you legally authorized to work in the United States?",
    profile,
    "",
    "linkedin",
  );
  assert.equal(usAuth.resolved, true);
  assert.equal(usAuth.value, "No");

  const usSponsor = resolveCandidateAnswer(
    "Do you require visa sponsorship to work in the United States?",
    profile,
    "",
    "linkedin",
  );
  assert.equal(usSponsor.resolved, true);
  assert.equal(usSponsor.value, "Yes");

  const hourly = resolveCandidateAnswer(
    "What is your expected hourly rate in USD/hr?",
    profile,
    "",
    "linkedin",
  );
  assert.equal(hourly.resolved, true);
  assert.equal(hourly.value, "$20-30/hr");
});

test("buildRecruiterHeadline packs Azure/Terraform/DevSecOps keywords within 250 chars", () => {
  const sampleText =
    "Azure Cloud Platform Engineer | Infrastructure Architect | Terraform | Azure Landing Zones | Hub-and-Spoke | DevSecOps | AKS | Kubernetes | Docker | Azure DevOps | GitHub Actions | Entra ID | RBAC | Key Vault | Azure Policy | Checkov | Trivy";
  const profile = extractProfileFromText(sampleText, "DevSecOps");
  const headline = buildRecruiterHeadline(profile, 7, 250);
  assert.ok(headline.length <= 250);
  assert.ok(headline.includes("Azure Cloud Platform Engineer"));
  assert.ok(headline.includes("Terraform"));
  assert.ok(headline.includes("Azure Landing Zones"));
  assert.ok(headline.includes("DevSecOps"));
  assert.ok(headline.includes("7+ Yrs"));
});
