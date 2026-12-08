import { access, readFile, readdir, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { checkSecurityChallenge, firstVisible } from "./browser.js";
import { log, logWarn } from "./logger.js";
import { parseResumePdf } from "./resume-parser.js";
import { getLocalDateString } from "./state.js";

export interface ResolvedResume {
  resumePath: string;
  filename: string;
  sizeKb: number;
  usedFallbackName: boolean;
}

function sanitizePart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export async function resolveAndValidateResume(
  resumeDir: string,
  maxResumeKb: number,
  fallbackRole = "DevOps",
): Promise<ResolvedResume> {
  const entries = await readdir(resumeDir, { withFileTypes: true });
  const pdfFiles = entries.filter(
    (entry) => entry.isFile() && /\.pdf$/i.test(entry.name),
  );

  if (pdfFiles.length === 0) {
    throw new Error(
      `No PDF found in resume folder (${resumeDir}). Put ONLY your single resume PDF in resume/.`,
    );
  }

  let selectedFilename = pdfFiles[0].name;

  if (pdfFiles.length > 1) {
    const withStats = await Promise.all(
      pdfFiles.map(async (f) => {
        const fullPath = path.join(resumeDir, f.name);
        const s = await stat(fullPath);
        return { name: f.name, fullPath, mtimeMs: s.mtimeMs };
      }),
    );
    withStats.sort((a, b) => b.mtimeMs - a.mtimeMs);
    selectedFilename = withStats[0].name;

    const toDelete = withStats.slice(1);
    logWarn(
      `Multiple PDFs found in resume/. Only put YOUR single resume in resume/. ` +
        `Keeping newest (${selectedFilename}) and deleting: ${toDelete.map((d) => d.name).join(", ")}`,
    );

    for (const oldFile of toDelete) {
      await unlink(oldFile.fullPath).catch(() => {});
    }
  }

  const originalPath = path.join(resumeDir, selectedFilename);
  await access(originalPath);
  const fileStat = await stat(originalPath);

  if (!fileStat.isFile() || fileStat.size === 0) {
    throw new Error("Resume file is missing or empty.");
  }

  if (fileStat.size > maxResumeKb * 1024) {
    throw new Error(`Resume exceeds configured ${maxResumeKb} KiB limit.`);
  }

  const file = await readFile(originalPath);
  if (file.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("Resume is not a valid PDF file.");
  }

  const currentDate = getLocalDateString();
  const parsedPdf = await parseResumePdf(originalPath, fallbackRole).catch(() => null);

  let firstName = parsedPdf?.firstName || "Candidate";
  let lastName = parsedPdf?.lastName || "Resume";
  let roleSlug = parsedPdf?.targetRole || sanitizePart(fallbackRole) || "DevOps";
  let usedFallbackName = firstName === "Candidate" && lastName === "Resume";

  // If mock/image-only PDF couldn't extract text, preserve non-date base if already structured
  if (!parsedPdf) {
    const baseNoDate = path
      .parse(selectedFilename)
      .name.replace(/_\d{4}-\d{2}-\d{2}$/, "");
    const parts = baseNoDate.split("_").filter(Boolean);
    if (parts.length >= 2) {
      firstName = sanitizePart(parts[0]);
      lastName = sanitizePart(parts[1]);
      roleSlug = parts[2] ? sanitizePart(parts.slice(2).join("_")) : roleSlug;
      usedFallbackName = false;
    }
  }

  const standardizedFilename = `${sanitizePart(firstName)}_${sanitizePart(lastName)}_${sanitizePart(roleSlug)}_${currentDate}.pdf`;
  const targetPath = path.join(resumeDir, standardizedFilename);

  if (selectedFilename !== standardizedFilename) {
    await rename(originalPath, targetPath);
    log(`Resume standardized: ${selectedFilename} -> ${standardizedFilename}`);
  } else {
    log(`Resume already matches standard format: ${standardizedFilename}`);
  }

  const sizeKb = Number((fileStat.size / 1024).toFixed(1));
  log(`PDF validated: ${standardizedFilename} (${sizeKb} KiB).`);

  return {
    resumePath: targetPath,
    filename: standardizedFilename,
    sizeKb,
    usedFallbackName,
  };
}

export async function renameResumeFromNaukriProfileIfNeeded(
  page: Page,
  resume: ResolvedResume,
  fallbackRole: string,
): Promise<ResolvedResume> {
  if (!resume.usedFallbackName) return resume;

  await page.goto("https://www.naukri.com/mnjuser/profile", {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await page.waitForTimeout(2000);

  const nameText = (
    await page
      .locator(".fullname, .user-name, h1")
      .first()
      .innerText()
      .catch(() => "")
  )
    .replace(/\s+/g, " ")
    .trim();

  const words = nameText
    .split(/\s+/)
    .map((w) => sanitizePart(w))
    .filter((w) => /^[A-Za-z]+$/.test(w));

  if (words.length < 2) return resume;

  const firstName = words[0];
  const lastName = words[words.length - 1];
  const roleSlug = sanitizePart(fallbackRole) || "DevOps";
  const newFilename = `${firstName}_${lastName}_${roleSlug}_${getLocalDateString()}.pdf`;
  const newPath = path.join(path.dirname(resume.resumePath), newFilename);

  if (newFilename !== resume.filename) {
    await rename(resume.resumePath, newPath);
    log(`Resume renamed from Naukri profile: ${resume.filename} -> ${newFilename}`);
    return {
      ...resume,
      resumePath: newPath,
      filename: newFilename,
      usedFallbackName: false,
    };
  }

  return resume;
}

export async function updateResumeOnNaukri(
  page: Page,
  resume: ResolvedResume,
): Promise<void> {
  await page.goto("https://www.naukri.com/mnjuser/profile", {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });

  await page.waitForLoadState("load", { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await checkSecurityChallenge(page);

  if (/nlogin\/login/i.test(page.url())) {
    throw new Error("Profile redirected to login. Authentication is not confirmed.");
  }

  const body = (
    await page
      .locator("body")
      .innerText()
      .catch(() => "")
  ).trim();

  if (body.length < 100 || !/\bResume\b/i.test(body)) {
    throw new Error("Profile content is blank or incomplete. Inspect artifacts/failure.png.");
  }

  const updateButton = await firstVisible([
    page.getByRole("button", { name: /update resume/i }),
    page.getByText("Update resume", { exact: true }),
  ]);

  if (!updateButton) {
    throw new Error("Profile loaded, but the Update resume control was not found.");
  }

  log("Profile and Update resume control detected.");
  await updateButton.scrollIntoViewIfNeeded();

  const chooserPromise = page.waitForEvent("filechooser", { timeout: 8000 });
  await updateButton.click();

  try {
    const chooser = await chooserPromise;
    await chooser.setFiles(resume.resumePath);
    log(`Resume selected for upload: ${resume.filename}`);
  } catch {
    const fileInputs = page.locator('input[type="file"]');
    const count = await fileInputs.count();
    if (count !== 1) {
      throw new Error(`Could not identify a unique file input. Found ${count}.`);
    }
    await fileInputs.first().setInputFiles(resume.resumePath);
    log(`Resume supplied to file input: ${resume.filename}`);
  }

  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    await checkSecurityChallenge(page);
    const pageText = (
      await page
        .locator("body")
        .innerText()
        .catch(() => "")
    ).slice(0, 20000);

    if (
      /file type not supported|upload failed|unable to upload|file size exceeded/i.test(
        pageText,
      )
    ) {
      throw new Error("Naukri displayed an upload error. Check file format and size.");
    }

    const toast = page
      .getByText(
        /resume uploaded successfully|resume updated successfully|successfully uploaded/i,
      )
      .first();

    if (await toast.isVisible().catch(() => false)) {
      log("Upload success message detected.");
      return;
    }

    await page.waitForTimeout(500);
  }

  throw new Error(
    `Upload success could not be verified for ${resume.filename}. Check Naukri profile manually.`,
  );
}

export async function detectNaukriNoticePeriodDays(page: Page): Promise<number | null> {
  const body = (
    await page
      .locator("body")
      .innerText()
      .catch(() => "")
  ).slice(0, 15000);

  if (/immediate\s*(?:joiner|available)|0\s*days/i.test(body)) return 0;
  if (/15\s*days\s*or\s*less/i.test(body)) return 15;
  if (/1\s*month/i.test(body)) return 30;
  if (/2\s*months/i.test(body)) return 60;
  if (/3\s*months/i.test(body)) return 90;
  return null;
}
