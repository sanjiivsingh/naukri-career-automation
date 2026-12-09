import type readline from "node:readline/promises";
import { normalizeQuestionKey } from "../../profile/answer-resolver.js";
import type { ProfileManager } from "../../profile/profile-manager.js";
import type { CandidateProfile } from "../../profile/profile-schema.js";

export interface InteractiveQuestionResult {
  action: "answered" | "skipped";
  answer?: string;
}

export async function promptSemiQuestion(
  rl: readline.Interface,
  jobTitle: string,
  company: string,
  question: string,
  options: string[],
  reason: string,
  profile: CandidateProfile,
  profileManager: ProfileManager,
  platform: "naukri" | "linkedin",
): Promise<InteractiveQuestionResult> {
  console.log("\n------------------------------------------------------------");
  console.log(`Semi-Auto Pause — ${jobTitle} @ ${company}`);
  console.log(`Question : ${question}`);
  if (options.length > 0) {
    console.log(`Options  : ${options.join(" | ")}`);
  }
  console.log(`Reason   : ${reason}`);
  console.log("------------------------------------------------------------");

  const ans = (
    await rl.question("Enter answer (or leave blank to SKIP this application): ")
  ).trim();

  if (!ans) {
    return { action: "skipped" };
  }

  const remember = (
    await rl.question("Remember this answer for future applications? [y/N]: ")
  ).trim();

  if (/^y/i.test(remember)) {
    const scopeAns = (
      await rl.question(`Scope: [1] All platforms  [2] ${platform} only (default 1): `)
    ).trim();
    const scope = scopeAns === "2" ? platform : "global";
    const key = normalizeQuestionKey(question);
    profile.rememberedAnswers[key] = {
      questionKey: key,
      questionSample: question.slice(0, 200),
      answer: ans,
      scope,
      provenance: "CONFIRMED",
      updatedAt: new Date().toISOString(),
    };
    await profileManager.save(profile);
    console.log(`Saved answer (${scope}) to candidate profile.`);
  }

  return { action: "answered", answer: ans };
}
