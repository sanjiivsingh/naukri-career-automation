import path from "node:path";
import type { ResumeProfile } from "../resume-parser.js";
import { atomicWriteJson, readJsonSafe } from "../storage/atomic-writer.js";
import {
  createEmptyProfile,
  makeField,
  mergeTrackedField,
  type CandidateProfile,
} from "./profile-schema.js";

export class ProfileManager {
  private readonly profilePath: string;

  constructor(profileDir: string) {
    this.profilePath = path.join(profileDir, "candidate-profile.json");
  }

  async load(): Promise<CandidateProfile> {
    const fallback = createEmptyProfile();
    const loaded = await readJsonSafe<CandidateProfile>(this.profilePath, fallback);
    return {
      ...fallback,
      ...loaded,
      automation: {
        ...fallback.automation,
        ...(loaded.automation ?? {}),
      },
      screeningDefaults: {
        ...fallback.screeningDefaults,
        ...(loaded.screeningDefaults ?? {}),
      },
      rememberedAnswers: loaded.rememberedAnswers ?? {},
    };
  }

  async save(profile: CandidateProfile): Promise<void> {
    await atomicWriteJson(this.profilePath, profile, 0o600);
  }

  enrichFromResume(
    profile: CandidateProfile,
    resume: ResumeProfile,
  ): CandidateProfile {
    const next = { ...profile };

    if (resume.firstName && resume.firstName !== "Candidate") {
      next.firstName = mergeTrackedField(
        next.firstName,
        makeField(resume.firstName, "EXTRACTED", 0.9),
      );
    }
    if (resume.lastName && resume.lastName !== "Resume") {
      next.lastName = mergeTrackedField(
        next.lastName,
        makeField(resume.lastName, "EXTRACTED", 0.9),
      );
    }
    if (resume.targetRole) {
      next.currentRole = mergeTrackedField(
        next.currentRole,
        makeField(resume.targetRole.replace(/_/g, " "), "EXTRACTED", 0.85),
      );
    }
    if (resume.skills.length > 0) {
      next.skills = mergeTrackedField(
        next.skills,
        makeField(resume.skills, "EXTRACTED", 0.9),
      );
    }

    const emailMatch = resume.rawText.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
    if (emailMatch) {
      next.email = mergeTrackedField(
        next.email,
        makeField(emailMatch[0], "EXTRACTED", 0.95),
      );
    }

    const qualMatch = resume.rawText.match(
      /\b(B\.?Tech|M\.?Tech|B\.?E\.?|M\.?E\.?|BCA|MCA|B\.?Sc|M\.?Sc|MBA|Bachelor(?:'s)?|Master(?:'s)?)\b/i,
    );
    if (qualMatch) {
      next.highestQualification = mergeTrackedField(
        next.highestQualification,
        makeField(qualMatch[1], "EXTRACTED", 0.85),
      );
    }

    const expMatch = resume.rawText.match(/(\d+)\+?\s*years?\s+of\s+(?:professional\s+)?experience/i);
    if (expMatch) {
      const yrs = Number(expMatch[1]);
      if (Number.isFinite(yrs) && yrs > 0 && yrs < 50) {
        next.totalExperienceYears = mergeTrackedField(
          next.totalExperienceYears,
          makeField(yrs, "EXTRACTED", 0.8),
        );
      }
    }

    return next;
  }

  audit(profile: CandidateProfile): Array<{
    field: string;
    value: string;
    provenance: string;
  }> {
    const rows: Array<{ field: string; value: string; provenance: string }> = [];
    const add = (name: string, f: { value: unknown; provenance: string }) => {
      rows.push({
        field: name,
        value:
          f.value === null || f.value === undefined
            ? "(not set)"
            : Array.isArray(f.value)
              ? f.value.join(", ")
              : String(f.value),
        provenance: f.provenance,
      });
    };

    add("First Name", profile.firstName);
    add("Last Name", profile.lastName);
    add("Current Role", profile.currentRole);
    add("Relevant Experience (yrs)", profile.relevantExperienceYears);
    add("Total Experience (yrs)", profile.totalExperienceYears);
    add("Notice Period (days)", profile.noticePeriodDays);
    add("Current CTC", profile.currentCtc);
    add("Expected CTC", profile.expectedCtc);
    add("Current Location", profile.currentLocation);
    add("Preferred Locations", profile.preferredLocations);
    add("Highest Qualification", profile.highestQualification);
    add("Willing to Relocate", profile.willingToRelocate);
    add("Holding Offer", profile.holdingOffer);
    add("Target Roles", profile.targetRoles);
    add("Skills", profile.skills);
    return rows;
  }
}
