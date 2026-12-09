import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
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

test("resolveAndValidateResume throws helpful error when no PDF exists", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "carauto-empty-"));
  try {
    await assert.rejects(
      () => resolveAndValidateResume(tempDir, 300, "DevOps"),
      /No PDF found/i,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("resolveAndValidateResume never deletes unselected PDFs when multiple exist", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "carauto-multi-"));
  try {
    const pdf1 = path.join(tempDir, "old_cv_v1.pdf");
    const pdf2 = path.join(tempDir, "Alex_Mercer_DevOps_2025-01-01.pdf");

    await writeFile(pdf1, "%PDF-1.4\n" + "%older pdf ".repeat(15) + "\n");
    await writeFile(pdf2, "%PDF-1.4\n" + "%newer pdf ".repeat(15) + "\n");

    // Without selectPdf callback, must fail safely and preserve both files
    await assert.rejects(
      () => resolveAndValidateResume(tempDir, 300, "DevOps"),
      /Multiple valid PDFs found/i,
    );
    assert.equal((await readdir(tempDir)).length, 2);

    // With selectPdf callback, renames only the chosen PDF and preserves the other
    const resolved = await resolveAndValidateResume(tempDir, 300, "DevOps", {
      selectPdf: async () => "Alex_Mercer_DevOps_2025-01-01.pdf",
    });
    assert.match(resolved.filename, /^Alex_Mercer_DevOps_\d{4}-\d{2}-\d{2}\.pdf$/);
    const remaining = await readdir(tempDir);
    assert.equal(remaining.length, 2);
    assert.ok(remaining.includes("old_cv_v1.pdf"));
    assert.ok(remaining.includes(resolved.filename));
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("resolveAndValidateResume handles filename collisions safely", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "carauto-collision-"));
  try {
    const today = new Date();
    const dateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const existingTarget = path.join(tempDir, `Alex_Mercer_DevOps_${dateStr}.pdf`);
    const incoming = path.join(tempDir, "Alex_Mercer_DevOps_2024-01-01.pdf");

    await writeFile(existingTarget, "%PDF-1.4\n" + "%existing ".repeat(15) + "\n");
    await writeFile(incoming, "%PDF-1.4\n" + "%incoming ".repeat(15) + "\n");

    const resolved = await resolveAndValidateResume(tempDir, 300, "DevOps", {
      selectPdf: async () => "Alex_Mercer_DevOps_2024-01-01.pdf",
    });
    assert.equal(resolved.filename, `Alex_Mercer_DevOps_${dateStr}_1.pdf`);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test("resolveAndValidateResume rejects non-PDF files", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "carauto-bad-"));
  try {
    const badPdf = path.join(tempDir, "Fake.pdf");
    await writeFile(badPdf, "NOT A PDF");

    await assert.rejects(
      () => resolveAndValidateResume(tempDir, 300),
      /No valid PDF/i,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});
