export type RemoteEligibilityTier =
  | "india_local"
  | "global_remote"
  | "unverified_remote"
  | "rejected";

export interface RemoteEligibilityResult {
  eligible: boolean;
  tier: RemoteEligibilityTier;
  country: string;
  reason: string;
}

const HARD_REJECT_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /\b(?:us|u\.s\.|united\s+states)\s+(?:citizens?|citizenship|residents?|green\s+card|work\s+authorization)\s+(?:only|required)\b|\b(?:usc|gc)\s*(?:only|\/)\b/i,
    reason: "Requires US citizenship, residency, or US work authorization",
  },
  {
    pattern:
      /\b(?:security\s+clearance|ts\/sci|secret\s+clearance|public\s+trust\s+clearance|fedramp\s+clearance)\b/i,
    reason: "Requires government security clearance",
  },
  {
    pattern:
      /\bmust\s+(?:be\s+)?(?:located|reside|living|based|authorized\s+to\s+work)\s+in\s+(?:the\s+)?(?:us|u\.s\.|united\s+states|uk|united\s+kingdom|eu|europe|canada|germany|netherlands|ireland|singapore|uae|australia)\b/i,
    reason: "Explicitly requires residency or authorization in a foreign country",
  },
  {
    pattern:
      /\b(?:authorized\s+to\s+work\s+in\s+(?:the\s+)?(?:us|uk|eu|canada|germany|australia)\s+without\s+sponsorship|no\s+(?:visa\s+)?sponsorship\s+(?:available|offered|provided)|cannot\s+sponsor\s+visas?|w2\s+only)\b/i,
    reason: "Requires local work authorization without sponsorship",
  },
  {
    pattern: /\b(?:relocation\s+required|must\s+relocate|willing\s+to\s+relocate\s+to)\b/i,
    reason: "Requires physical relocation",
  },
  {
    pattern: /\b(?:100%\s+on-?site|on-?site\s+only|strictly\s+on-?site)\b/i,
    reason: "Requires onsite attendance",
  },
];

const GLOBAL_REMOTE_PATTERN =
  /\b(?:worldwide|work\s+from\s+anywhere|anywhere\s+in\s+the\s+world|global\s+remote|remote\s+(?:from|in)\s+india|international\s+remote|remote\s+contractor|independent\s+contractor|employer\s+of\s+record|\beor\b|deel|remote\.com|oyster|distributed\s+(?:engineering\s+)?team|apac\s+remote|emea\s+remote|latam\/apac|open\s+to\s+india)\b/i;

const INDIA_LOCATION_PATTERN =
  /\b(?:india|bengaluru|bangalore|gurugram|gurgaon|noida|hyderabad|pune|mumbai|chennai|delhi|kolkata|ahmedabad|remote\s*\(india\))\b/i;

export function detectJobCountry(location: string): string {
  const loc = location.trim();
  if (!loc) return "Unspecified";
  if (INDIA_LOCATION_PATTERN.test(loc)) return "India";
  const countries = [
    "United States",
    "United Kingdom",
    "Germany",
    "Netherlands",
    "Ireland",
    "Singapore",
    "United Arab Emirates",
    "UAE",
    "Canada",
    "Australia",
    "European Union",
    "EMEA",
    "APAC",
    "Worldwide",
  ];
  for (const c of countries) {
    if (new RegExp(`\\b${c}\\b`, "i").test(loc)) return c;
  }
  return loc;
}

/**
 * Hard filter for remote eligibility from India.
 * High technical match scores must never override explicit residency or work-auth restrictions.
 */
export function evaluateRemoteEligibilityFromIndia(
  jobText: string,
  location: string,
): RemoteEligibilityResult {
  const combined = `${location}\n${jobText}`;
  const country = detectJobCountry(location);

  for (const rule of HARD_REJECT_PATTERNS) {
    if (rule.pattern.test(combined)) {
      return {
        eligible: false,
        tier: "rejected",
        country,
        reason: rule.reason,
      };
    }
  }

  if (INDIA_LOCATION_PATTERN.test(location)) {
    return {
      eligible: true,
      tier: "india_local",
      country: "India",
      reason: "India-based or India-remote role",
    };
  }

  if (GLOBAL_REMOTE_PATTERN.test(combined)) {
    return {
      eligible: true,
      tier: "global_remote",
      country,
      reason: "Explicitly supports global/international remote or EOR/contractor from India",
    };
  }

  if (/\bremote\b/i.test(combined)) {
    return {
      eligible: true,
      tier: "unverified_remote",
      country,
      reason: `Marked Remote (${country}), but India eligibility is not explicitly stated — verify before final submit`,
    };
  }

  return {
    eligible: false,
    tier: "rejected",
    country,
    reason: `Not confirmed Remote-eligible from India (${country})`,
  };
}
