export type Provenance = "CONFIRMED" | "EXTRACTED" | "INFERRED" | "UNKNOWN";

export interface TrackedField<T> {
  value: T | null;
  provenance: Provenance;
  confidence: number; // 0..1
  updatedAt: string;
  confirmedByUser: boolean;
}

export interface RememberedAnswer {
  questionKey: string;
  questionSample: string;
  answer: string;
  scope: "global" | "naukri" | "linkedin";
  provenance: Provenance;
  updatedAt: string;
}

export interface CandidateProfile {
  version: 1;
  firstName: TrackedField<string>;
  lastName: TrackedField<string>;
  email: TrackedField<string>;
  phone: TrackedField<string>;
  currentRole: TrackedField<string>;
  totalExperienceYears: TrackedField<number>;
  relevantExperienceYears: TrackedField<number>;
  skills: TrackedField<string[]>;
  highestQualification: TrackedField<string>;
  certifications: TrackedField<string[]>;
  currentLocation: TrackedField<string>;
  preferredLocations: TrackedField<string[]>;
  targetRoles: TrackedField<string[]>;
  noticePeriodDays: TrackedField<number>;
  currentCtc: TrackedField<string>;
  expectedCtc: TrackedField<string>;
  expectedHourlyRate?: TrackedField<string>;
  authorizedCountries?: TrackedField<string[]>;
  willingToRelocate: TrackedField<boolean>;
  holdingOffer: TrackedField<boolean>;
  selectedResumePath: TrackedField<string>;
  rememberedAnswers: Record<string, RememberedAnswer>;
  screeningDefaults: {
    workAuthorized: boolean;
    willingForWfoOnsite: boolean;
    willingForShifts: boolean;
    willingForRelocation: boolean;
    backgroundCheckConsent: boolean;
    defaultNoticePeriodDays: number;
    salutation?: string;
  };
  automation: {
    authorizedFullAuto: boolean;
    profileOnlyMode?: boolean;
    requirePerJobApproval: boolean;
    naukriEnabled: boolean;
    linkedinEnabled: boolean;
    linkedinRemoteOnly?: boolean;
    linkedinLocations?: string[];
    naukriDailyCap: number;
    linkedinDailyCap: number;
    minMatchScore: number;
    maxFreshnessDays: number;
    scheduleKind: "manual" | "once" | "twice" | "startup" | "startup_daily" | "custom";
    scheduleTimes: string[];
    scheduleDaysOfWeek: number[];
    timezone: string;
  };
}

export function unknownField<T>(): TrackedField<T> {
  return {
    value: null,
    provenance: "UNKNOWN",
    confidence: 0,
    updatedAt: new Date().toISOString(),
    confirmedByUser: false,
  };
}

export function makeField<T>(
  value: T,
  provenance: Provenance,
  confidence = provenance === "CONFIRMED" ? 1 : provenance === "EXTRACTED" ? 0.85 : 0.6,
): TrackedField<T> {
  return {
    value,
    provenance,
    confidence,
    updatedAt: new Date().toISOString(),
    confirmedByUser: provenance === "CONFIRMED",
  };
}

const PROVENANCE_RANK: Record<Provenance, number> = {
  CONFIRMED: 4,
  EXTRACTED: 3,
  INFERRED: 2,
  UNKNOWN: 1,
};

export function mergeTrackedField<T>(
  existing: TrackedField<T>,
  incoming: TrackedField<T>,
): TrackedField<T> {
  if (incoming.value === null || incoming.value === undefined) return existing;
  if (existing.value === null || existing.value === undefined) return incoming;
  if (PROVENANCE_RANK[incoming.provenance] >= PROVENANCE_RANK[existing.provenance]) {
    return incoming;
  }
  return existing;
}

export function createEmptyProfile(): CandidateProfile {
  return {
    version: 1,
    firstName: unknownField(),
    lastName: unknownField(),
    email: unknownField(),
    phone: unknownField(),
    currentRole: unknownField(),
    totalExperienceYears: unknownField(),
    relevantExperienceYears: unknownField(),
    skills: unknownField(),
    highestQualification: unknownField(),
    certifications: unknownField(),
    currentLocation: unknownField(),
    preferredLocations: unknownField(),
    targetRoles: unknownField(),
    noticePeriodDays: unknownField(),
    currentCtc: unknownField(),
    expectedCtc: unknownField(),
    expectedHourlyRate: unknownField(),
    authorizedCountries: makeField(["India"], "CONFIRMED", 1),
    willingToRelocate: unknownField(),
    holdingOffer: unknownField(),
    selectedResumePath: unknownField(),
    rememberedAnswers: {},
    screeningDefaults: {
      workAuthorized: true,
      willingForWfoOnsite: true,
      willingForShifts: true,
      willingForRelocation: true,
      backgroundCheckConsent: true,
      defaultNoticePeriodDays: 0,
      salutation: "Mr.",
    },
    automation: {
      authorizedFullAuto: false,
      profileOnlyMode: false,
      requirePerJobApproval: false,
      naukriEnabled: true,
      linkedinEnabled: true,
      linkedinRemoteOnly: false,
      linkedinLocations: ["India"],
      naukriDailyCap: 10,
      linkedinDailyCap: 25,
      minMatchScore: 30,
      maxFreshnessDays: 15,
      scheduleKind: "startup_daily",
      scheduleTimes: ["09:00", "21:00"],
      scheduleDaysOfWeek: [],
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
    },
  };
}
