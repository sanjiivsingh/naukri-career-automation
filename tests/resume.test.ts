import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveAndValidateResume } from "../src/resume.js";

test("resolveAndValidateResume renames PDF with today's date and validates header", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "naukri-resume-test-"));
  try {
    const samplePdf = path.join(tempDir, "Test_Resume_2025-01-01.pdf");
    await writeFile(samplePdf, "%PDF-1.4\n" + "%mock pdf content ".repeat(10) + "\n");

    const resolved = await resolveAndValidateResume(tempDir, 300);
    assert.match(resolved.filename, /^Test_Resume_\d{4}-\d{2}-\d{2}\.pdf$/);
    assert.ok(resolved.sizeKb > 0);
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
