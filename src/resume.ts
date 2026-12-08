import { access, readFile, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { checkSecurityChallenge, firstVisible } from "./browser.js";
import { log } from "./logger.js";
import { getLocalDateString } from "./state.js";

export interface ResolvedResume {
  resumePath: string;
  filename: string;
  sizeKb: number;
}

export async function resolveAndValidateResume(
  resumeDir: string,
  maxResumeKb: number,
): Promise<ResolvedResume> {
  const entries = await readdir(resumeDir, { withFileTypes: true });
  const pdfFiles = entries.filter(
    (entry) => entry.isFile() && /\.pdf$/i.test(entry.name),
  );

  if (pdfFiles.length === 0) {
    throw new Error(`No PDF found in resume folder: ${resumeDir}`);
  }

  if (pdfFiles.length > 1) {
    throw new Error(
      `Multiple PDFs found: ${pdfFiles.map((f) => f.name).join(", ")}. Keep exactly one PDF in resume/.`,
    );
  }

  const originalFilename = pdfFiles[0].name;
  const parsed = path.parse(originalFilename);
  const currentDate = getLocalDateString();
  const baseName = parsed.name.replace(/_\d{4}-\d{2}-\d{2}$/, "");
  const renamedFilename = `${baseName}_${currentDate}${parsed.ext}`;

  const originalPath = path.join(resumeDir, originalFilename);
  const renamedPath = path.join(resumeDir, renamedFilename);

  if (originalFilename !== renamedFilename) {
    await rename(originalPath, renamedPath);
    log(`Resume renamed: ${originalFilename} -> ${renamedFilename}`);
  } else {
    log(`Resume already has today's date: ${renamedFilename}`);
  }

  await access(renamedPath);
  const fileStat = await stat(renamedPath);
  if (!fileStat.isFile() || fileStat.size === 0) {
    throw new Error("Resume file is missing or empty.");
  }

  if (fileStat.size > maxResumeKb * 1024) {
    throw new Error(`Resume exceeds configured ${maxResumeKb} KiB limit.`);
  }

  const file = await readFile(renamedPath);
  if (file.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("Resume is not a valid PDF file.");
  }

  const sizeKb = Number((fileStat.size / 1024).toFixed(1));
  log(`PDF validated: ${renamedFilename} (${sizeKb} KiB).`);

  return {
    resumePath: renamedPath,
    filename: renamedFilename,
    sizeKb,
  };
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
