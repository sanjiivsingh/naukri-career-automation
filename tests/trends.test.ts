import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { extractProfileFromText } from "../src/resume-parser.js";
import { buildMarketInsights, recordMarketTrends } from "../src/trends.js";

test("recordMarketTrends and buildMarketInsights identify missing high-demand skills", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "naukri-trends-test-"));
  try {
    const profile = extractProfileFromText(
      "Cloud & DevSecOps Engineer with Azure, Terraform, Docker, Kubernetes",
    );

    await recordMarketTrends(
      tempDir,
      [
        {
          jobId: "1",
          title: "Senior DevOps Engineer",
          company: "A",
          experienceText: "4-7 Yrs",
          location: "Remote",
          snippet: "Azure, Terraform, AWS, Jenkins, Prometheus, Grafana",
          url: "https://example.com/1",
        },
        {
          jobId: "2",
          title: "Platform Engineer",
          company: "B",
          experienceText: "5-8 Yrs",
          location: "Bengaluru",
          snippet: "Kubernetes, AWS, Jenkins, ArgoCD, Terraform",
          url: "https://example.com/2",
        },
      ],
      "2026-12-09",
    );

    const insights = await buildMarketInsights(tempDir, profile, "2026-12-09");
    assert.equal(insights.totalJobsAnalyzed, 2);
    assert.ok(insights.topMarketSkills.some((s) => s.skill === "aws"));
    assert.ok(insights.missingKeywords.some((m) => m.skill === "aws"));
    assert.ok(insights.missingKeywords.some((m) => m.skill === "jenkins"));
    assert.ok(insights.recommendations.length >= 2);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
