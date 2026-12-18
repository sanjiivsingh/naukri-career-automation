import {
  evaluateRemoteEligibilityFromIndia,
  type RemoteEligibilityResult,
} from "./discovery/remote-eligibility.js";
import { KNOWN_SKILLS, type ResumeProfile } from "./resume-parser.js";

export interface JobListing {
  jobId: string;
  title: string;
  company: string;
  experienceText: string;
  location: string;
  postedAgeText?: string;
  snippet: string;
  url: string;
}

export interface ScoreBreakdown {
  skillsPct: number;
  rolePct: number;
  experiencePct: number;
  locationPct: number;
  freshnessPct: number;
}

export interface JobMatchResult {
  eligible: boolean;
  score: number;
  breakdown: ScoreBreakdown;
  matchedSkills: string[];
  missingSkills: string[];
  improvementTip: string;
  reason: string;
}

const EXCLUDED_TITLE_PATTERN =
  /\b(intern|internship|fresher|trainee|sales|telecaller|bpo|customer\s+support|recruiter|hr\s+executive|accountant|graphic\s+designer|content\s+writer|data\s+entry)\b/i;

const CORE_ROLE_PATTERN =
  /\b(devsecops|devops|cloud\s+engineer|platform\s+engineer|site\s+reliability|sre|infrastructure\s+engineer|azure\s+engineer|kubernetes|terraform|cloud\s+security|freelance\s+devops|contract\s+devops)\b/i;

export function parsePostedDays(text: string | undefined): number | null {
  if (!text) return null;
  const normalized = text.toLowerCase().trim();
  if (!normalized) return null;

  if (/\b(just\s+now|today|few\s+hours\s+ago|\d+\s+hours?\s+ago)\b/.test(normalized)) {
    return 0;
  }

  const plusDays = normalized.match(/(\d+)\+\s*days?\s*ago/);
  if (plusDays) {
    return Number(plusDays[1]) + 1;
  }

  const daysMatch = normalized.match(/(\d+)\s*days?\s*ago/);
  if (daysMatch) {
    return Number(daysMatch[1]);
  }

  const weeksMatch = normalized.match(/(\d+)\s*weeks?\s*ago/);
  if (weeksMatch) {
    return Number(weeksMatch[1]) * 7;
  }

  const monthsMatch = normalized.match(/(\d+)\s*months?\s*ago/);
  if (monthsMatch) {
    return Number(monthsMatch[1]) * 30;
  }

  return null;
}

function parseExperienceRange(text: string): { min: number; max: number } | null {
  const match = text.match(/(\d+)\s*[-–to]+\s*(\d+)\s*(?:yrs?|years?)/i);
  if (!match) return null;
  const min = Number(match[1]);
  const max = Number(match[2]);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

function extractJobSkills(text: string): string[] {
  const normalized = text.toLowerCase();
  return KNOWN_SKILLS.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    return regex.test(normalized);
  });
}

/**
 * Recruiter / ATS 4-pillar weighted scoring (0-100):
 *  1. Skills Overlap      (45 pts): % of job's required skills found in resume
 *  2. Role / Title Fit    (25 pts): Core role title alignment
 *  3. Experience Fit      (20 pts): Candidate years within job's min-max band
 *  4. Location Fit        (10 pts): Preferred location / Remote / Hybrid match
 */
export function scoreJobMatch(
  job: JobListing,
  profile: ResumeProfile,
  options: {
    experienceYears: number;
    minMatchScore: number;
    jobFreshnessDays?: number;
    preferredLocations?: string[];
  },
): JobMatchResult {
  const maxDays = options.jobFreshnessDays ?? 15;
  const postedDays = parsePostedDays(job.postedAgeText ?? job.snippet);
  const zeroBreakdown: ScoreBreakdown = {
    skillsPct: 0,
    rolePct: 0,
    experiencePct: 0,
    locationPct: 0,
    freshnessPct: 0,
  };

  if (postedDays !== null && postedDays > maxDays) {
    return {
      eligible: false,
      score: 0,
      breakdown: zeroBreakdown,
      matchedSkills: [],
      missingSkills: [],
      improvementTip: "Skipped (older than freshness window)",
      reason: `Posted ${postedDays} days ago (exceeds ${maxDays}-day limit)`,
    };
  }

  if (EXCLUDED_TITLE_PATTERN.test(job.title)) {
    return {
      eligible: false,
      score: 0,
      breakdown: zeroBreakdown,
      matchedSkills: [],
      missingSkills: [],
      improvementTip: "Excluded non-target role",
      reason: "Excluded non-matching role title",
    };
  }

  const expRange = parseExperienceRange(job.experienceText);
  if (expRange) {
    if (expRange.max < Math.max(1, options.experienceYears - 3)) {
      return {
        eligible: false,
        score: 0,
        breakdown: zeroBreakdown,
        matchedSkills: [],
        missingSkills: [],
        improvementTip: "Too junior for profile",
        reason: `Experience range too junior (${job.experienceText})`,
      };
    }
    if (expRange.min > options.experienceYears + 4) {
      return {
        eligible: false,
        score: 0,
        breakdown: zeroBreakdown,
        matchedSkills: [],
        missingSkills: [],
        improvementTip: "Experience requirement exceeds profile",
        reason: `Experience requirement too high (${job.experienceText})`,
      };
    }
  }

  const haystack = `${job.title} ${job.snippet}`.toLowerCase();
  const jobSkills = extractJobSkills(haystack);
  const resumeSkillSet = new Set(profile.skills.map((s) => s.toLowerCase()));

  const matchedSkills = jobSkills.filter((s) => resumeSkillSet.has(s));
  const missingSkills = jobSkills.filter((s) => !resumeSkillSet.has(s));

  // 1. Skills Overlap (40 pts)
  const skillsPct =
    jobSkills.length > 0 ? Math.round((matchedSkills.length / jobSkills.length) * 100) : 25;
  const skillsScore = Math.round((skillsPct / 100) * 40);

  // 2. Role / Title Fit (25 pts)
  let rolePct = 0;
  if (CORE_ROLE_PATTERN.test(job.title)) {
    rolePct = 100;
  } else if (profile.roleTerms.some((term) => job.title.toLowerCase().includes(term))) {
    rolePct = 88;
  } else if (/\b(cloud|security|linux|automation|infra)\b/i.test(job.title)) {
    rolePct = 48;
  }
  const titleScore = Math.round((rolePct / 100) * 25);

  // 3. Experience Fit (15 pts)
  let experiencePct = 60;
  if (expRange) {
    if (options.experienceYears >= expRange.min && options.experienceYears <= expRange.max) {
      experiencePct = 100;
    } else if (
      options.experienceYears >= expRange.min - 1 &&
      options.experienceYears <= expRange.max + 1
    ) {
      experiencePct = 70;
    } else {
      experiencePct = 30;
    }
  }
  const expScore = Math.round((experiencePct / 100) * 15);

  // 4. Location Fit (10 pts)
  let locationPct = 40;
  const locLower = job.location.toLowerCase();
  const prefLocs = (options.preferredLocations ?? []).map((l) => l.toLowerCase());
  if (
    /remote|hybrid|anywhere/i.test(locLower) ||
    prefLocs.some((pref) => locLower.includes(pref))
  ) {
    locationPct = 100;
  }
  const locationScore = Math.round((locationPct / 100) * 10);

  // 5. Freshness (10 pts)
  let freshnessPct = 70;
  if (postedDays !== null) {
    freshnessPct = postedDays <= 2 ? 100 : postedDays <= 7 ? 80 : 60;
  }
  const freshnessScore = Math.round((freshnessPct / 100) * 10);

  const score = Math.min(
    100,
    skillsScore + titleScore + expScore + locationScore + freshnessScore,
  );
  const breakdown: ScoreBreakdown = {
    skillsPct,
    rolePct,
    experiencePct,
    locationPct,
    freshnessPct,
  };

  const tips: string[] = [];
  if (missingSkills.length > 0) {
    tips.push(`Add skills: ${missingSkills.slice(0, 4).join(", ")}`);
  }
  if (rolePct < 100) {
    tips.push("Align headline/summary with job title");
  }
  if (experiencePct < 100 && expRange) {
    tips.push(`Highlight ${expRange.min}-${expRange.max} yrs relevant work`);
  }
  const improvementTip =
    tips.length > 0 ? tips.join(" · ") : "Strong ATS match across skills, role & experience";

  if (score < options.minMatchScore) {
    return {
      eligible: false,
      score,
      breakdown,
      matchedSkills,
      missingSkills,
      improvementTip,
      reason: `ATS score ${score} below threshold ${options.minMatchScore}`,
    };
  }

  return {
    eligible: true,
    score,
    breakdown,
    matchedSkills,
    missingSkills,
    improvementTip,
    reason: `ATS score ${score}/100 (skills ${skillsPct}%, role ${rolePct}%, exp ${experiencePct}%, loc ${locationPct}%, fresh ${freshnessPct}%)`,
  };
}

export type JdRecommendation = "APPLY" | "REVIEW" | "SKIP";

export interface InternationalJdEvaluation {
  eligible: boolean;
  score: number;
  recommendation: JdRecommendation;
  remoteEligibility: RemoteEligibilityResult;
  matchedSkills: string[];
  missingSkills: string[];
  reason: string;
}

/**
 * Weighted International JD Evaluation (Section 4.5):
 *  - Core technical alignment      : 35%
 *  - Relevant professional exp     : 25%
 *  - Azure & Terraform alignment   : 15%
 *  - DevOps / DevSecOps alignment  : 10%
 *  - Remote eligibility from India : 10%
 *  - Seniority alignment           : 5%
 * Hard filter: residency/work-auth restrictions always reject regardless of score.
 */
export function evaluateInternationalJd(
  job: JobListing,
  profile: ResumeProfile,
  experienceYears: number,
  maxFreshnessDays = 7,
): InternationalJdEvaluation {
  const remoteEligibility = evaluateRemoteEligibilityFromIndia(
    `${job.title}\n${job.snippet}`,
    job.location,
  );

  const haystack = `${job.title}\n${job.snippet}`.toLowerCase();
  const jobSkills = extractJobSkills(haystack);
  const resumeSkillSet = new Set(profile.skills.map((s) => s.toLowerCase()));
  const matchedSkills = jobSkills.filter((s) => resumeSkillSet.has(s));
  const missingSkills = jobSkills.filter((s) => !resumeSkillSet.has(s));

  if (!remoteEligibility.eligible) {
    return {
      eligible: false,
      score: 0,
      recommendation: "SKIP",
      remoteEligibility,
      matchedSkills,
      missingSkills,
      reason: `Location restriction: ${remoteEligibility.reason}`,
    };
  }

  const postedDays = parsePostedDays(job.postedAgeText ?? job.snippet);
  if (postedDays !== null && postedDays > maxFreshnessDays) {
    return {
      eligible: false,
      score: 0,
      recommendation: "SKIP",
      remoteEligibility,
      matchedSkills,
      missingSkills,
      reason: `Posted ${postedDays} days ago (exceeds ${maxFreshnessDays}-day limit)`,
    };
  }

  if (EXCLUDED_TITLE_PATTERN.test(job.title)) {
    return {
      eligible: false,
      score: 0,
      recommendation: "SKIP",
      remoteEligibility,
      matchedSkills,
      missingSkills,
      reason: "Excluded non-target title",
    };
  }

  // 1. Core technical alignment (35 pts)
  const techRatio = jobSkills.length > 0 ? matchedSkills.length / jobSkills.length : 0.4;
  const techScore = Math.round(techRatio * 35);

  // 2. Relevant professional experience (25 pts)
  const expRange = parseExperienceRange(`${job.experienceText} ${job.snippet}`);
  let expScore = 18;
  if (expRange) {
    if (experienceYears >= expRange.min && experienceYears <= expRange.max) expScore = 25;
    else if (experienceYears >= expRange.min - 1 && experienceYears <= expRange.max + 2) expScore = 20;
    else if (expRange.min > experienceYears + 4) expScore = 5;
    else expScore = 12;
  }

  // 3. Azure & Terraform alignment (15 pts)
  const hasAzure = /\bazure\b/i.test(haystack);
  const hasTerraform = /\bterraform\b/i.test(haystack);
  const azureTfScore = hasAzure && hasTerraform ? 15 : hasAzure || hasTerraform ? 10 : 3;

  // 4. DevOps / DevSecOps alignment (10 pts)
  const devsecopsScore = /\b(devsecops|devops|ci\/cd|github actions|azure devops|kubernetes|aks)\b/i.test(
    haystack,
  )
    ? 10
    : 4;

  // 5. Remote eligibility from India (10 pts)
  const remoteScore =
    remoteEligibility.tier === "global_remote" || remoteEligibility.tier === "india_local"
      ? 10
      : 6;

  // 6. Seniority alignment (5 pts)
  const seniorityScore = /\b(senior|lead|staff|principal|architect|platform)\b/i.test(job.title)
    ? 5
    : 3;

  const score = Math.min(
    100,
    techScore + expScore + azureTfScore + devsecopsScore + remoteScore + seniorityScore,
  );

  let recommendation: JdRecommendation = "SKIP";
  if (score >= 70) {
    recommendation = remoteEligibility.tier === "unverified_remote" && score < 80 ? "REVIEW" : "APPLY";
  } else if (score >= 60) {
    recommendation = "REVIEW";
  }

  return {
    eligible: recommendation !== "SKIP",
    score,
    recommendation,
    remoteEligibility,
    matchedSkills,
    missingSkills,
    reason: `JD Score ${score}/100 (${recommendation}) · ${remoteEligibility.reason}`,
  };
}
