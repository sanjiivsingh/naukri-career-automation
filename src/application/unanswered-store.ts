import path from "node:path";
import { normalizeQuestionKey } from "../profile/answer-resolver.js";
import { atomicWriteJson, readJsonSafe } from "../storage/atomic-writer.js";

export interface UnansweredQuestionRecord {
  questionKey: string;
  question: string;
  options: string[];
  platform: "naukri" | "linkedin";
  jobTitle: string;
  company: string;
  reason: string;
  lastSeenAt: string;
}

const FILE_NAME = "unanswered-questions.json";

export async function loadUnansweredQuestions(
  stateDir: string,
): Promise<UnansweredQuestionRecord[]> {
  const filePath = path.join(stateDir, FILE_NAME);
  return readJsonSafe<UnansweredQuestionRecord[]>(filePath, []);
}

export async function recordUnansweredQuestion(
  stateDir: string,
  entry: Omit<UnansweredQuestionRecord, "questionKey" | "lastSeenAt">,
): Promise<void> {
  const clean = entry.question.trim();
  if (!clean) return;
  const questionKey = normalizeQuestionKey(clean);
  if (!questionKey) return;

  const list = await loadUnansweredQuestions(stateDir);
  const existingIdx = list.findIndex((item) => item.questionKey === questionKey);
  const record: UnansweredQuestionRecord = {
    ...entry,
    question: clean.slice(0, 300),
    questionKey,
    lastSeenAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    list.push(record);
  }

  await atomicWriteJson(path.join(stateDir, FILE_NAME), list.slice(-100));
}

export async function removeUnansweredQuestion(
  stateDir: string,
  questionKey: string,
): Promise<void> {
  const list = await loadUnansweredQuestions(stateDir);
  const filtered = list.filter((item) => item.questionKey !== questionKey);
  await atomicWriteJson(path.join(stateDir, FILE_NAME), filtered);
}
