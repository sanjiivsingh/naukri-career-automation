import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { JobListing } from "./job-matcher.js";
import type { ResumeProfile } from "./resume-parser.js";

const MARKET_SKILLS = [
  "aws",
  "azure",
  "gcp",
  "terraform",
  "kubernetes",
  "eks",
  "aks",
  "openshift",
  "docker",
  "helm",
  "argocd",
  "gitops",
  "ci/cd",
  "github actions",
  "azure devops",
  "jenkins",
  "gitlab",
  "ansible",
  "prometheus",
  "grafana",
  "datadog",
  "elk",
  "splunk",
  "python",
  "golang",
  "bash",
  "linux",
  "devsecops",
  "sre",
  "trivy",
  "checkov",
  "sonarqube",
  "sast",
  "dast",
  "vault",
  "istio",
  "finops",
  "cloud security",
  "rbac",
  "postgresql",
];

export interface MarketTrendsStore {
  byDate: Record<
    string,
    {
      totalJobsAnalyzed: number;
      skillCounts: Record<string, number>;
    }
  >;
}

export interface MarketInsights {
  totalJobsAnalyzed: number;
  topMarketSkills: Array<{ skill: string; count: number; percent: number }>;
  missingKeywords: Array<{ skill: string; count: number; percent: number }>;
  recommendations: string[];
}

export async function recordMarketTrends(
  stateDir: string,
  jobs: JobListing[],
  date: string,
): Promise<void> {
  if (jobs.length === 0) return;
  await mkdir(stateDir, { recursive: true });
  const filePath = path.join(stateDir, "market-trends.json");

  let store: MarketTrendsStore = { byDate: {} };
  try {
    const raw = await readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as MarketTrendsStore;
    if (parsed && typeof parsed.byDate === "object") {
      store = parsed;
    }
  } catch {
    // Fresh store
  }

  const dayEntry = store.byDate[date] ?? { totalJobsAnalyzed: 0, skillCounts: {} };

  for (const job of jobs) {
    dayEntry.totalJobsAnalyzed += 1;
    const text = `${job.title} ${job.snippet}`.toLowerCase();
    for (const skill of MARKET_SKILLS) {
      const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
      if (regex.test(text)) {
        dayEntry.skillCounts[skill] = (dayEntry.skillCounts[skill] || 0) + 1;
      }
    }
  }

  store.byDate[date] = dayEntry;
  await writeFile(filePath, JSON.stringify(store, null, 2), { mode: 0o600 });
}

export async function buildMarketInsights(
  stateDir: string,
  profile: ResumeProfile,
  date: string,
): Promise<MarketInsights> {
  const filePath = path.join(stateDir, "market-trends.json");
  let store: MarketTrendsStore = { byDate: {} };
  try {
    const raw = await readFile(filePath, "utf8");
    store = JSON.parse(raw) as MarketTrendsStore;
  } catch {
    return {
      totalJobsAnalyzed: 0,
      topMarketSkills: [],
      missingKeywords: [],
      recommendations: [],
    };
  }

  const dayEntry = store.byDate[date];
  if (!dayEntry || dayEntry.totalJobsAnalyzed === 0) {
    return {
      totalJobsAnalyzed: 0,
      topMarketSkills: [],
      missingKeywords: [],
      recommendations: [],
    };
  }

  const resumeLower = profile.rawText.toLowerCase();
  const resumeSkillSet = new Set(profile.skills.map((s) => s.toLowerCase()));

  const ranked = Object.entries(dayEntry.skillCounts)
    .map(([skill, count]) => ({
      skill,
      count,
      percent: Math.round((count / dayEntry.totalJobsAnalyzed) * 100),
    }))
    .sort((a, b) => b.count - a.count);

  const topMarketSkills = ranked.slice(0, 10);
  const missingKeywords = ranked
    .filter((item) => !resumeSkillSet.has(item.skill) && !resumeLower.includes(item.skill))
    .slice(0, 6);

  const recommendations: string[] = [];

  if (missingKeywords.length > 0) {
    const topMissing = missingKeywords
      .slice(0, 4)
      .map((m) => `${m.skill.toUpperCase()} (${m.percent}%)`)
      .join(", ");
    recommendations.push(
      `If you have hands-on familiarity with ${topMissing}, add them to your Technical Skills and 1–2 project bullets—recruiters are actively filtering for these keywords right now.`,
    );
  }

  if (topMarketSkills.length > 0) {
    const top3 = topMarketSkills
      .slice(0, 3)
      .map((s) => s.skill.toUpperCase())
      .join(", ");
    recommendations.push(
      `Lead your Professional Summary and top bullet points with ${top3}, as these appeared most frequently across today's ${dayEntry.totalJobsAnalyzed} scanned listings.`,
    );
  }

  recommendations.push(
    "Keep measurable impact metrics (e.g., deployment speed, cost reduction, vulnerability scan coverage) in your top 3 bullets to improve ATS shortlisting.",
  );

  return {
    totalJobsAnalyzed: dayEntry.totalJobsAnalyzed,
    topMarketSkills,
    missingKeywords,
    recommendations,
  };
}
