import type { CandidateProfile, Provenance } from "./profile-schema.js";

export interface AnswerResolution {
  resolved: boolean;
  value: string | null;
  provenance: Provenance;
  questionKey: string;
  reason: string;
}

function formatCtcForQuestion(rawCtc: string, questionLower: string): string {
  const numMatch = rawCtc.match(/(\d+(?:\.\d+)?)/);
  if (!numMatch) return rawCtc;
  const num = Number(numMatch[1]);
  const isLpa = /lpa|lac|lakh/i.test(rawCtc) || num < 200;

  if (/\b(?:in\s+)?inr\b/i.test(questionLower) && !/lac|lakh|lpa/i.test(questionLower)) {
    return isLpa ? String(Math.round(num * 100000)) : String(Math.round(num));
  }
  if (/lac|lakh|lpa/i.test(questionLower)) {
    return isLpa ? String(num) : String(Number((num / 100000).toFixed(2)));
  }
  return rawCtc;
}

function isTopicInResume(topic: string, resumeRawText: string): boolean {
  const lower = resumeRawText.toLowerCase();
  const t = topic.toLowerCase().trim();
  if (lower.includes(t)) return true;

  if (/ci\s*[\/-]?\s*cd/i.test(t)) {
    return /ci\s*[\/-]?\s*cd|cicd|github actions|azure devops|jenkins|gitlab/i.test(lower);
  }
  if (/\bdast\b/i.test(t)) {
    return /\bdast\b|owasp|zap|devsecops|appsec/i.test(lower);
  }
  if (/\bsast\b/i.test(t)) {
    return /\bsast\b|sonarqube|checkov|trivy|semgrep|devsecops/i.test(lower);
  }

  const tokens = t
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !/^(on-prem|onprem|managed|cloud|enterprise|basic|advanced|pipeline|pipelines)$/.test(tok));
  return tokens.some((tok) => lower.includes(tok));
}

export function normalizeQuestionKey(questionText: string): string {
  return questionText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export function resolveCandidateAnswer(
  questionText: string,
  profile: CandidateProfile,
  resumeRawText: string,
  platform: "naukri" | "linkedin" = "naukri",
): AnswerResolution {
  const key = normalizeQuestionKey(questionText);

  // 1. Check explicitly remembered answers first (exact or high-overlap fuzzy match)
  const remembered = profile.rememberedAnswers[key];
  if (
    remembered &&
    (remembered.scope === "global" || remembered.scope === platform) &&
    remembered.answer.trim()
  ) {
    return {
      resolved: true,
      value: remembered.answer,
      provenance: remembered.provenance,
      questionKey: key,
      reason: "Matched remembered user answer",
    };
  }

  const keyTokens = new Set(key.split(" ").filter((t) => t.length > 2));
  if (keyTokens.size >= 3) {
    for (const entry of Object.values(profile.rememberedAnswers)) {
      if (entry.scope !== "global" && entry.scope !== platform) continue;
      if (!entry.answer.trim()) continue;
      const entryTokens = new Set(entry.questionKey.split(" ").filter((t) => t.length > 2));
      if (entryTokens.size === 0) continue;
      let overlap = 0;
      for (const tok of keyTokens) {
        if (entryTokens.has(tok)) overlap++;
      }
      const jaccard = overlap / (keyTokens.size + entryTokens.size - overlap);
      if (overlap >= 3 && jaccard >= 0.65) {
        return {
          resolved: true,
          value: entry.answer,
          provenance: entry.provenance,
          questionKey: key,
          reason: "Matched similar remembered user answer",
        };
      }
    }
  }

  const q = questionText.toLowerCase();

  // 2. Compensation — NEVER fabricate; only use CONFIRMED values
  if (/current\s*(?:ctc|salary|package).*expected|expected.*current\s*(?:ctc|salary|package)/i.test(q)) {
    if (
      profile.currentCtc.provenance === "CONFIRMED" &&
      profile.expectedCtc.provenance === "CONFIRMED" &&
      profile.currentCtc.value &&
      profile.expectedCtc.value
    ) {
      return {
        resolved: true,
        value: `Current CTC: ${profile.currentCtc.value}, Expected CTC: ${profile.expectedCtc.value}`,
        provenance: "CONFIRMED",
        questionKey: key,
        reason: "Confirmed current and expected CTC",
      };
    }
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Current/Expected CTC not confirmed by user",
    };
  }

  if (/hourly\s*rate|rate\s*per\s*hour|\$\s*\/\s*hr|usd\s*\/\s*hr/i.test(q)) {
    if (profile.expectedHourlyRate?.provenance === "CONFIRMED" && profile.expectedHourlyRate.value) {
      return {
        resolved: true,
        value: profile.expectedHourlyRate.value,
        provenance: "CONFIRMED",
        questionKey: key,
        reason: "Confirmed expected hourly rate",
      };
    }
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Expected hourly rate not confirmed by user",
    };
  }

  if (/expected\s*(?:annual\s*)?(?:ctc|salary|package|compensation)/i.test(q)) {
    if (profile.expectedCtc.provenance === "CONFIRMED" && profile.expectedCtc.value) {
      return {
        resolved: true,
        value: formatCtcForQuestion(profile.expectedCtc.value, q),
        provenance: "CONFIRMED",
        questionKey: key,
        reason: "Confirmed expected CTC",
      };
    }
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Expected CTC not confirmed by user",
    };
  }

  if (/current\s*(?:annual\s*)?(?:ctc|salary|package|compensation)/i.test(q)) {
    if (profile.currentCtc.provenance === "CONFIRMED" && profile.currentCtc.value) {
      return {
        resolved: true,
        value: formatCtcForQuestion(profile.currentCtc.value, q),
        provenance: "CONFIRMED",
        questionKey: key,
        reason: "Confirmed current CTC",
      };
    }
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Current CTC not confirmed by user",
    };
  }

  // 3. Notice period — only if CONFIRMED or EXTRACTED (never fabricated)
  if (/currently\s*serving\s*notice|serving\s*notice\s*period/i.test(q)) {
    if (
      (profile.noticePeriodDays.provenance === "CONFIRMED" ||
        profile.noticePeriodDays.provenance === "EXTRACTED") &&
      profile.noticePeriodDays.value !== null
    ) {
      return {
        resolved: true,
        value: profile.noticePeriodDays.value === 0 ? "No" : "Yes",
        provenance: profile.noticePeriodDays.provenance,
        questionKey: key,
        reason: "Derived from verified notice period",
      };
    }
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Notice period not confirmed by user",
    };
  }

  if (/notice\s*period|how soon|join/i.test(q)) {
    if (
      (profile.noticePeriodDays.provenance === "CONFIRMED" ||
        profile.noticePeriodDays.provenance === "EXTRACTED") &&
      profile.noticePeriodDays.value !== null
    ) {
      return {
        resolved: true,
        value: String(profile.noticePeriodDays.value),
        provenance: profile.noticePeriodDays.provenance,
        questionKey: key,
        reason: "Verified notice period",
      };
    }
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Notice period not confirmed by user",
    };
  }

  // 4. Offer in hand / Relocation — only if CONFIRMED
  if (/holding.*offer|offer in hand/i.test(q)) {
    if (
      profile.holdingOffer.provenance === "CONFIRMED" &&
      profile.holdingOffer.value !== null
    ) {
      return {
        resolved: true,
        value: profile.holdingOffer.value ? "Yes" : "No",
        provenance: "CONFIRMED",
        questionKey: key,
        reason: "Confirmed offer status",
      };
    }
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Offer status not confirmed by user",
    };
  }

  if (/willing to relocate|relocate|relocation/i.test(q)) {
    if (
      profile.willingToRelocate.provenance === "CONFIRMED" &&
      profile.willingToRelocate.value !== null
    ) {
      return {
        resolved: true,
        value: profile.willingToRelocate.value ? "Yes" : "No",
        provenance: "CONFIRMED",
        questionKey: key,
        reason: "Confirmed relocation preference",
      };
    }
    const defReloc = profile.screeningDefaults?.willingForRelocation ?? true;
    return {
      resolved: true,
      value: defReloc ? "Yes" : "No",
      provenance: "INFERRED",
      questionKey: key,
      reason: "Smart screening default (editable via 'carauto profile defaults')",
    };
  }

  if (/work(?:ing)?\s*from\s*office|\bwfo\b|onsite|on-site|hybrid|commute|living\s*in|travel\s*to\s*office/i.test(q)) {
    const defWfo = profile.screeningDefaults?.willingForWfoOnsite ?? true;
    return {
      resolved: true,
      value: defWfo ? "Yes" : "No",
      provenance: "INFERRED",
      questionKey: key,
      reason: "Smart screening default (editable via 'carauto profile defaults')",
    };
  }

  if (/rotational\s*shift|night\s*shift|24\s*x?\s*7|flexible\s*(?:with|for)?\s*shift|working\s*in\s*shifts/i.test(q)) {
    const defShift = profile.screeningDefaults?.willingForShifts ?? true;
    return {
      resolved: true,
      value: defShift ? "Yes" : "No",
      provenance: "INFERRED",
      questionKey: key,
      reason: "Smart screening default (editable via 'carauto profile defaults')",
    };
  }

  const foreignAuthMatch = q.match(
    /\b(united\s+states|u\.s\.|us|uk|united\s+kingdom|germany|netherlands|ireland|singapore|uae|united\s+arab\s+emirates|canada|australia|european\s+union|eu)\b/i,
  );
  const authorizedCountries = (profile.authorizedCountries?.value ?? ["India"]).map((c) =>
    c.toLowerCase(),
  );

  if (/require\s*(?:visa\s*)?sponsorship|need\s*sponsorship/i.test(q)) {
    if (foreignAuthMatch && !authorizedCountries.some((c) => foreignAuthMatch[1].toLowerCase().includes(c))) {
      return {
        resolved: true,
        value: "Yes",
        provenance: "CONFIRMED",
        questionKey: key,
        reason: `Work authorization is India-only; sponsorship/EOR needed for ${foreignAuthMatch[1]}`,
      };
    }
    const auth = profile.screeningDefaults?.workAuthorized ?? true;
    return {
      resolved: true,
      value: auth ? "No" : "Yes",
      provenance: "INFERRED",
      questionKey: key,
      reason: "Smart screening default (editable via 'carauto profile defaults')",
    };
  }

  if (/legally\s*authorized|authorized\s*to\s*work|eligible\s*to\s*work|work\s*permit/i.test(q)) {
    if (foreignAuthMatch && !authorizedCountries.some((c) => foreignAuthMatch[1].toLowerCase().includes(c))) {
      return {
        resolved: true,
        value: "No",
        provenance: "CONFIRMED",
        questionKey: key,
        reason: `Work authorization is India-only; do not claim authorization in ${foreignAuthMatch[1]}`,
      };
    }
    const auth = profile.screeningDefaults?.workAuthorized ?? true;
    return {
      resolved: true,
      value: auth ? "Yes" : "No",
      provenance: "INFERRED",
      questionKey: key,
      reason: "Smart screening default (editable via 'carauto profile defaults')",
    };
  }

  if (/background\s*(?:check|verification)|bgv|drug\s*(?:test|screen)|consent|terms\s*(?:and|&)\s*conditions/i.test(q)) {
    const bgv = profile.screeningDefaults?.backgroundCheckConsent ?? true;
    return {
      resolved: true,
      value: bgv ? "Yes" : "No",
      provenance: "INFERRED",
      questionKey: key,
      reason: "Smart screening default (editable via 'carauto profile defaults')",
    };
  }

  if (/^\s*salutation\s*$/i.test(q) || /\b(salutation|prefix|title)\b.*\bmr\b/i.test(q)) {
    return {
      resolved: true,
      value: profile.screeningDefaults?.salutation || "Mr.",
      provenance: "INFERRED",
      questionKey: key,
      reason: "Smart screening default salutation",
    };
  }

  // 4b. Yes/No skill-familiarity questions ("Have you worked on On-prem Kubernetes?")
  const workedMatch = q.match(
    /(?:have you worked (?:on|with)|are you familiar with|do you have (?:hands-on )?(?:experience|knowledge) (?:in|of|with))\s+([a-z0-9 .+#/-]{2,40})/i,
  );
  if (workedMatch && !/how many|years|yrs/i.test(q)) {
    const topic = workedMatch[1].replace(/[?.,!]+$/, "").trim();
    if (isTopicInResume(topic, resumeRawText)) {
      return {
        resolved: true,
        value: "Yes",
        provenance: "EXTRACTED",
        questionKey: key,
        reason: `Skill "${topic}" verified in resume`,
      };
    }
  }

  // 5. Total / Relevant Experience
  if (/total\s*(?:work\s*)?experience/i.test(q)) {
    if (profile.totalExperienceYears.value !== null) {
      return {
        resolved: true,
        value: String(profile.totalExperienceYears.value),
        provenance: profile.totalExperienceYears.provenance,
        questionKey: key,
        reason: "Verified total experience",
      };
    }
  }

  if (/experience|how many years|yrs|years of/i.test(q)) {
    const topicMatch = q.match(
      /(?:experience|exp)\s+(?:do you have\s+)?(?:in|with|on)\s+([a-z0-9 .+#/-]{2,35})/i,
    );
    if (topicMatch) {
      const topic = topicMatch[1].replace(/[?.,!]+$/, "").trim();
      const isGeneric = /^(?:total|relevant|overall|it|software|cloud|devops|devsecops|work)$/i.test(
        topic,
      );
      if (!isGeneric && !isTopicInResume(topic, resumeRawText)) {
        return {
          resolved: false,
          value: null,
          provenance: "UNKNOWN",
          questionKey: key,
          reason: `Skill "${topic}" not found in resume`,
        };
      }
    }

    if (profile.relevantExperienceYears.value !== null) {
      return {
        resolved: true,
        value: String(profile.relevantExperienceYears.value),
        provenance: profile.relevantExperienceYears.provenance,
        questionKey: key,
        reason: "Verified relevant experience",
      };
    }
  }

  // 6. Location & Qualification
  if (/current\s*location|where.*located|reside|city/i.test(q)) {
    if (profile.currentLocation.value) {
      return {
        resolved: true,
        value: profile.currentLocation.value,
        provenance: profile.currentLocation.provenance,
        questionKey: key,
        reason: "Verified current location",
      };
    }
  }

  if (/qualification|highest\s*degree|education|bachelor|master|degree/i.test(q)) {
    if (profile.highestQualification.value) {
      return {
        resolved: true,
        value: profile.highestQualification.value,
        provenance: profile.highestQualification.provenance,
        questionKey: key,
        reason: "Verified qualification",
      };
    }
  }

  return {
    resolved: false,
    value: null,
    provenance: "UNKNOWN",
    questionKey: key,
    reason: "No verified profile answer for this question",
  };
}

/**
 * Matches a desired answer string against a list of UI option labels
 * (radio buttons, pills, or <select> options).
 */
export function matchBestOption(
  desiredValue: string,
  options: string[],
  questionText = "",
): string | null {
  const cleanOptions = options.map((o) => o.trim()).filter(Boolean);
  if (cleanOptions.length === 0) return null;

  const target = desiredValue.trim().toLowerCase();

  // 1. Exact case-insensitive match
  const exact = cleanOptions.find((o) => o.toLowerCase() === target);
  if (exact) return exact;

  // 2. Notice period special mapping ("0" -> "Available now" / "Immediate")
  if (/notice|how soon|join/i.test(questionText) && (target === "0" || target === "immediate")) {
    const imm = cleanOptions.find((o) =>
      /available\s*now|immediate|0\s*days|0\s*-\s*15|less\s*than\s*15/i.test(o),
    );
    if (imm) return imm;
  }

  // 3. Yes / No semantic matching
  if (target === "yes" || target === "true") {
    const yesOpt = cleanOptions.find((o) =>
      /^(?:yes|yeah|yep|i\s*agree|agree|comfortable|willing|available)\b/i.test(o),
    );
    if (yesOpt) return yesOpt;
  }
  if (target === "no" || target === "false") {
    const noOpt = cleanOptions.find((o) =>
      /^(?:no|nope|not\s*applicable|n\/a|none|no\s*experience)\b/i.test(o),
    );
    if (noOpt) return noOpt;
  }

  // 4. Numeric range matching (e.g. "5" -> "3-6 years", "4 - 6 yrs", "5+ years", "<6 years")
  const num = Number(target.replace(/[^0-9.]/g, ""));
  if (Number.isFinite(num) && /^\d+(?:\.\d+)?/.test(target)) {
    for (const opt of cleanOptions) {
      const range = opt.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/i);
      if (range) {
        const low = Number(range[1]);
        const high = Number(range[2]);
        if (num >= low && num <= high) return opt;
      }
      const lt = opt.match(/(?:<|less\s*than|under)\s*(\d+(?:\.\d+)?)/i);
      if (lt && num < Number(lt[1])) return opt;

      const gte = opt.match(/(?:>|more\s*than|above)\s*(\d+(?:\.\d+)?)/i);
      if (gte && num > Number(gte[1])) return opt;

      const plus = opt.match(/(\d+(?:\.\d+)?)\s*\+/);
      if (plus && num >= Number(plus[1])) return opt;

      const exactNum = opt.match(/^\s*(\d+(?:\.\d+)?)\s*(?:yrs?|years?)?\s*$/i);
      if (exactNum && Number(exactNum[1]) === num) return opt;
    }
  }

  // 5. Substring match fallback
  const sub = cleanOptions.find(
    (o) => o.toLowerCase().includes(target) || target.includes(o.toLowerCase()),
  );
  return sub ?? null;
}
