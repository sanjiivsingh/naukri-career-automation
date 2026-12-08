import assert from "node:assert/strict";
import test from "node:test";
import { parsePostedDays, scoreJobMatch } from "../src/job-matcher.js";
import { extractProfileFromText } from "../src/resume-parser.js";

const SAMPLE_RESUME = `
ALEX MERCER
Cloud & DevSecOps Engineer
Azure | Terraform | Kubernetes | CI/CD | Cloud Security
Skills: Microsoft Azure, Terraform, Azure RBAC, Key Vault, Checkov, tfsec,
TFLint, Trivy, Gitleaks, SonarQube, GitHub Actions, Azure DevOps, Docker,
Kubernetes, AKS, Helm, Linux, Bash, Python.
`;

test("extractProfileFromText detects core DevSecOps and Azure skills", () => {
  const profile = extractProfileFromText(SAMPLE_RESUME);
  assert.ok(profile.roleTerms.includes("devsecops"));
  assert.ok(profile.skills.includes("azure"));
  assert.ok(profile.skills.includes("terraform"));
  assert.ok(profile.skills.includes("trivy"));
  assert.ok(profile.skills.includes("kubernetes"));
});

test("scoreJobMatch accepts strong DevSecOps job match", () => {
  const profile = extractProfileFromText(SAMPLE_RESUME);
  const result = scoreJobMatch(
    {
      jobId: "123456",
      title: "Senior DevSecOps Engineer - Azure & Terraform",
      company: "Example Corp",
      experienceText: "4-8 Yrs",
      location: "Gurugram",
      snippet: "Azure, Terraform, AKS, Kubernetes, GitHub Actions, Trivy, Checkov, AWS",
      url: "https://www.naukri.com/job-listings-123456",
    },
    profile,
    {
      experienceYears: 5,
      minMatchScore: 30,
      preferredLocations: ["Gurugram"],
    },
  );

  assert.equal(result.eligible, true);
  assert.ok(result.score >= 70);
  assert.ok(result.matchedSkills.includes("azure"));
  assert.ok(result.matchedSkills.includes("terraform"));
  assert.ok(result.missingSkills.includes("aws"));
  assert.match(result.improvementTip, /Add skills: aws/i);
});

test("scoreJobMatch rejects unrelated roles and junior-only roles", () => {
  const profile = extractProfileFromText(SAMPLE_RESUME);

  const salesJob = scoreJobMatch(
    {
      jobId: "222",
      title: "Inside Sales Executive",
      company: "Sales Co",
      experienceText: "3-5 Yrs",
      location: "Noida",
      snippet: "B2B sales and cold calling",
      url: "https://www.naukri.com/job-listings-222",
    },
    profile,
    { experienceYears: 5, minMatchScore: 20 },
  );
  assert.equal(salesJob.eligible, false);

  const internJob = scoreJobMatch(
    {
      jobId: "333",
      title: "DevOps Engineer",
      company: "Startup",
      experienceText: "0-1 Yrs",
      location: "Remote",
      snippet: "Azure, Docker",
      url: "https://www.naukri.com/job-listings-333",
    },
    profile,
    { experienceYears: 5, minMatchScore: 20 },
  );
  assert.equal(internJob.eligible, false);
});

test("scoreJobMatch enforces 7-day freshness limit", () => {
  const profile = extractProfileFromText(SAMPLE_RESUME);
  assert.equal(parsePostedDays("Just Now"), 0);
  assert.equal(parsePostedDays("5 Days Ago"), 5);
  assert.equal(parsePostedDays("30+ Days Ago"), 31);

  const staleJob = scoreJobMatch(
    {
      jobId: "444",
      title: "Senior DevSecOps Engineer",
      company: "Old Post Corp",
      experienceText: "5-8 Yrs",
      location: "Gurugram",
      postedAgeText: "12 Days Ago",
      snippet: "Azure, Terraform, AKS, Trivy",
      url: "https://www.naukri.com/job-listings-444",
    },
    profile,
    { experienceYears: 5, minMatchScore: 20, jobFreshnessDays: 7 },
  );
  assert.equal(staleJob.eligible, false);
  assert.match(staleJob.reason, /7-day limit/);
});
