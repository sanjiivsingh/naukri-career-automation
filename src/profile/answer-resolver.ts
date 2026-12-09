import type { CandidateProfile, Provenance } from "./profile-schema.js";

export interface AnswerResolution {
  resolved: boolean;
  value: string | null;
  provenance: Provenance;
  questionKey: string;
  reason: string;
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

  // 1. Check explicitly remembered answers first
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

  if (/expected\s*(?:ctc|salary|package|compensation)/i.test(q)) {
    if (profile.expectedCtc.provenance === "CONFIRMED" && profile.expectedCtc.value) {
      return {
        resolved: true,
        value: profile.expectedCtc.value,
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

  if (/current\s*(?:ctc|salary|package|compensation)/i.test(q)) {
    if (profile.currentCtc.provenance === "CONFIRMED" && profile.currentCtc.value) {
      return {
        resolved: true,
        value: profile.currentCtc.value,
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

  if (/willing to relocate|relocate|comfortable working from|work from office/i.test(q)) {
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
    return {
      resolved: false,
      value: null,
      provenance: "UNKNOWN",
      questionKey: key,
      reason: "Relocation preference not confirmed by user",
    };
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
      if (!isGeneric && !resumeRawText.toLowerCase().includes(topic)) {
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
