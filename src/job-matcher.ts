import type { ResumeProfile } from "./resume-parser.js";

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

export interface JobMatchResult {
  eligible: boolean;
  score: number;
  matchedSkills: string[];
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

export function scoreJobMatch(
  job: JobListing,
  profile: ResumeProfile,
  options: { experienceYears: number; minMatchScore: number; jobFreshnessDays?: number },
): JobMatchResult {
  const maxDays = options.jobFreshnessDays ?? 15;
  const postedDays = parsePostedDays(job.postedAgeText ?? job.snippet);
  if (postedDays !== null && postedDays > maxDays) {
    return {
      eligible: false,
      score: 0,
      matchedSkills: [],
      reason: `Posted ${postedDays} days ago (exceeds ${maxDays}-day limit)`,
    };
  }
  if (EXCLUDED_TITLE_PATTERN.test(job.title)) {
    return {
      eligible: false,
      score: 0,
      matchedSkills: [],
      reason: "Excluded non-matching role title",
    };
  }

  const expRange = parseExperienceRange(job.experienceText);
  if (expRange) {
    if (expRange.max < Math.max(1, options.experienceYears - 3)) {
      return {
        eligible: false,
        score: 0,
        matchedSkills: [],
        reason: `Experience range too junior (${job.experienceText})`,
      };
    }
    if (expRange.min > options.experienceYears + 4) {
      return {
        eligible: false,
        score: 0,
        matchedSkills: [],
        reason: `Experience requirement too high (${job.experienceText})`,
      };
    }
  }

  const haystack = `${job.title} ${job.snippet}`.toLowerCase();
  const matchedSkills = profile.skills.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    return regex.test(haystack);
  });

  let score = 0;

  // Title relevance (up to 40 points)
  if (CORE_ROLE_PATTERN.test(job.title)) {
    score += 35;
  } else if (profile.roleTerms.some((term) => job.title.toLowerCase().includes(term))) {
    score += 30;
  } else if (/\b(cloud|security|linux|automation|infra)\b/i.test(job.title)) {
    score += 15;
  }

  // Skill overlap against resume (up to 65 points)
  score += Math.min(65, matchedSkills.length * 10);
  score = Math.min(100, score);

  if (score < options.minMatchScore) {
    return {
      eligible: false,
      score,
      matchedSkills,
      reason: `Score ${score} below threshold ${options.minMatchScore}`,
    };
  }

  return {
    eligible: true,
    score,
    matchedSkills,
    reason: `Matched ${matchedSkills.length} resume skills (score ${score})`,
  };
}
