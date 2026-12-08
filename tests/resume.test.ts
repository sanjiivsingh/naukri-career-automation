import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { extractNameAndRole } from "../src/resume-parser.js";
import { resolveAndValidateResume } from "../src/resume.js";

test("extractNameAndRole extracts FirstName, LastName, and TargetRole", () => {
  const res = extractNameAndRole(
    "ALEX MERCER\nCloud & DevSecOps Engineer\nAzure | Terraform",
    ["devsecops", "devops"],
  );
  assert.equal(res.firstName, "Alex");
  assert.equal(res.lastName, "Mercer");
  assert.equal(res.targetRole, "DevSecOps");
});

test("resolveAndValidateResume prunes older PDFs and standardizes filename", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "naukri-resume-test-"));
  try {
    const olderPdf = path.join(tempDir, "old_cv_v1.pdf");
    const newerPdf = path.join(tempDir, "Alex_Mercer_DevOps_2025-01-01.pdf");

    await writeFile(olderPdf, "%PDF-1.4\n" + "%older pdf ".repeat(15) + "\n");
    await writeFile(newerPdf, "%PDF-1.4\n" + "%newer pdf ".repeat(15) + "\n");

    const oldTime = new Date(Date.now() - 60_000);
    await utimes(olderPdf, oldTime, oldTime);

    const resolved = await resolveAndValidateResume(tempDir, 300, "DevOps");
    assert.match(resolved.filename, /^Alex_Mercer_DevOps_\d{4}-\d{2}-\d{2}\.pdf$/);
    assert.ok(resolved.sizeKb > 0);

    const remaining = await readdir(tempDir);
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0], resolved.filename);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("resolveAndValidateResume rejects non-PDF files", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "naukri-resume-bad-"));
  try {
    const badPdf = path.join(tempDir, "Fake.pdf");
    await writeFile(badPdf, "NOT A PDF");

    await assert.rejects(
      () => resolveAndValidateResume(tempDir, 300),
      /not a valid PDF/i,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
