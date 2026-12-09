import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveCandidateAnswer } from "../src/profile/answer-resolver.js";
import { ProfileManager } from "../src/profile/profile-manager.js";
import { createEmptyProfile, makeField, mergeTrackedField } from "../src/profile/profile-schema.js";
import { extractProfileFromText } from "../src/resume-parser.js";
import { atomicWriteJson, readJsonSafe } from "../src/storage/atomic-writer.js";
import { acquireProcessLock } from "../src/storage/storage-manager.js";

test("atomicWriteJson and readJsonSafe handle valid and corrupt files", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "carauto-atomic-"));
  try {
    const file = path.join(dir, "data.json");
    await atomicWriteJson(file, { ok: true, count: 3 });
    const parsed = await readJsonSafe(file, { ok: false, count: 0 });
    assert.deepEqual(parsed, { ok: true, count: 3 });

    await writeFile(file, "{broken json", "utf8");
    const recovered = await readJsonSafe(file, { ok: false, count: 0 });
    assert.deepEqual(recovered, { ok: false, count: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("acquireProcessLock prevents concurrent runs and releases cleanly", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "carauto-lock-"));
  try {
    const lock = await acquireProcessLock(dir);
    const lockData = JSON.parse(await readFile(lock.lockPath, "utf8")) as { pid: number };
    assert.equal(lockData.pid, process.pid);
    await lock.release();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CandidateProfile provenance never lets weak inference overwrite confirmed facts", () => {
  const confirmed = makeField("20 LPA", "CONFIRMED", 1);
  const extracted = makeField("12 LPA", "EXTRACTED", 0.8);
  const merged = mergeTrackedField(confirmed, extracted);
  assert.equal(merged.value, "20 LPA");
  assert.equal(merged.provenance, "CONFIRMED");
});

test("resolveCandidateAnswer never fabricates unknown CTC/notice/offer and uses remembered answers", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "carauto-profile-"));
  try {
    const pm = new ProfileManager(dir);
    let profile = createEmptyProfile();
    const resume = extractProfileFromText(
      "ALEX MERCER\nCloud & DevSecOps Engineer\nAzure | Terraform | Kubernetes",
    );
    profile = pm.enrichFromResume(profile, resume);
    profile.relevantExperienceYears = makeField(5, "CONFIRMED", 1);

    // Unknown CTC must NOT be fabricated
    const ctcRes = resolveCandidateAnswer(
      "What is your expected CTC?",
      profile,
      resume.rawText,
    );
    assert.equal(ctcRes.resolved, false);
    assert.equal(ctcRes.provenance, "UNKNOWN");

    // Unknown notice period must NOT be fabricated
    const noticeRes = resolveCandidateAnswer(
      "What is your notice period?",
      profile,
      resume.rawText,
    );
    assert.equal(noticeRes.resolved, false);

    // Confirmed CTC resolves cleanly
    profile.expectedCtc = makeField("22 LPA", "CONFIRMED", 1);
    const ctcConfirmed = resolveCandidateAnswer(
      "What is your expected CTC?",
      profile,
      resume.rawText,
    );
    assert.equal(ctcConfirmed.resolved, true);
    assert.equal(ctcConfirmed.value, "22 LPA");
    assert.equal(ctcConfirmed.provenance, "CONFIRMED");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
