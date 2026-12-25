import { existsSync } from "node:fs";
import { access, readFile, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { checkSecurityChallenge, firstVisible } from "./browser.js";
import { log } from "./logger.js";
import { parseResumePdf, type ResumeProfile } from "./resume-parser.js";
import { getLocalDateString } from "./state.js";

export interface ResolvedResume {
  resumePath: string;
  filename: string;
  sizeKb: number;
  usedFallbackName: boolean;
}

export interface ResolveResumeOptions {
  preferredFilename?: string;
  selectPdf?: (candidates: string[]) => Promise<string>;
}

function sanitizePart(value: string): string {
  return value
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export async function listValidResumePdfs(
  resumeDir: string,
  maxResumeKb: number,
): Promise<Array<{ name: string; fullPath: string; sizeKb: number }>> {
  if (!existsSync(resumeDir)) return [];
  const entries = await readdir(resumeDir, { withFileTypes: true });
  const pdfFiles = entries.filter(
    (entry) => entry.isFile() && /\.pdf$/i.test(entry.name),
  );

  const valid: Array<{ name: string; fullPath: string; sizeKb: number }> = [];
  for (const entry of pdfFiles) {
    const fullPath = path.join(resumeDir, entry.name);
    const fileStat = await stat(fullPath);
    if (!fileStat.isFile() || fileStat.size === 0) continue;
    if (fileStat.size > maxResumeKb * 1024) continue;
    const head = await readFile(fullPath).catch(() => null);
    if (!head || head.subarray(0, 5).toString("ascii") !== "%PDF-") continue;
    valid.push({
      name: entry.name,
      fullPath,
      sizeKb: Number((fileStat.size / 1024).toFixed(1)),
    });
  }
  return valid;
}

export async function resolveAndValidateResume(
  resumeDir: string,
  maxResumeKb: number,
  fallbackRole = "DevOps",
  options: ResolveResumeOptions = {},
): Promise<ResolvedResume> {
  if (!existsSync(resumeDir)) {
    throw new Error(
      `Resume folder not found: ${resumeDir}. Place your resume PDF in this folder.`,
    );
  }

  const entries = await readdir(resumeDir, { withFileTypes: true });
  const allPdfs = entries.filter(
    (entry) => entry.isFile() && /\.pdf$/i.test(entry.name),
  );

  if (allPdfs.length === 0) {
    throw new Error(
      `No PDF found in resume folder (${resumeDir}). Add a valid PDF resume to continue.`,
    );
  }

  const validPdfs = await listValidResumePdfs(resumeDir, maxResumeKb);
  if (validPdfs.length === 0) {
    throw new Error(
      `No valid PDF (<= ${maxResumeKb} KiB with %PDF- header) found in ${resumeDir}.`,
    );
  }

  let selectedFilename: string;

  if (validPdfs.length === 1) {
    selectedFilename = validPdfs[0].name;
  } else if (
    options.preferredFilename &&
    validPdfs.some((p) => p.name === options.preferredFilename)
  ) {
    selectedFilename = options.preferredFilename;
  } else if (options.selectPdf) {
    selectedFilename = await options.selectPdf(validPdfs.map((p) => p.name));
  } else {
    throw new Error(
      `Multiple valid PDFs found in ${resumeDir}: ${validPdfs.map((p) => p.name).join(", ")}. ` +
        `Run 'carauto resume select' or keep exactly one PDF in the folder.`,
    );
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

  const baseTarget = `${sanitizePart(firstName)}_${sanitizePart(lastName)}_${sanitizePart(roleSlug)}_${currentDate}`;
  let standardizedFilename = `${baseTarget}.pdf`;
  let targetPath = path.join(resumeDir, standardizedFilename);

  if (selectedFilename !== standardizedFilename) {
    // Collision-safe: never overwrite a different existing PDF
    let counter = 1;
    while (existsSync(targetPath) && targetPath !== originalPath) {
      standardizedFilename = `${baseTarget}_${counter}.pdf`;
      targetPath = path.join(resumeDir, standardizedFilename);
      counter++;
    }

    await rename(originalPath, targetPath);
    // Validate resulting PDF after rename
    const postRead = await readFile(targetPath);
    if (postRead.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("Renamed PDF failed post-rename integrity check.");
    }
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
  let newFilename = `${firstName}_${lastName}_${roleSlug}_${getLocalDateString()}.pdf`;
  let newPath = path.join(path.dirname(resume.resumePath), newFilename);

  if (newFilename !== resume.filename && !existsSync(newPath)) {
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
    throw new Error("Profile content is blank or incomplete. Inspect failure diagnostics.");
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

const PRIORITY_RECRUITER_KEYWORDS: Array<[RegExp, string]> = [
  [/\bazure\b/i, "Azure"],
  [/\bterraform\b/i, "Terraform"],
  [/landing\s+zone/i, "Azure Landing Zones"],
  [/hub[\s-]+and[\s-]+spoke/i, "Hub-and-Spoke"],
  [/\bdevsecops\b/i, "DevSecOps"],
  [/\baks\b/i, "AKS"],
  [/\bkubernetes\b/i, "Kubernetes"],
  [/\bdocker\b/i, "Docker"],
  [/azure\s+devops/i, "Azure DevOps"],
  [/github\s+actions/i, "GitHub Actions"],
  [/\bci\s*\/\s*cd\b/i, "CI/CD"],
  [/entra\s+id/i, "Entra ID"],
  [/\brbac\b/i, "RBAC"],
  [/key\s+vault/i, "Key Vault"],
  [/azure\s+policy/i, "Azure Policy"],
  [/private\s+endpoint/i, "Private Endpoints"],
  [/azure\s+firewall/i, "Azure Firewall"],
  [/\bcheckov\b/i, "Checkov"],
  [/\btrivy\b/i, "Trivy"],
  [/\binfracost\b/i, "Infracost"],
  [/app\s+service/i, "App Service"],
  [/\bpostgresql\b/i, "PostgreSQL"],
  [/\biac\b|infrastructure\s+as\s+code/i, "IaC"],
];

export function buildRecruiterHeadline(
  resumeProfile: ResumeProfile,
  experienceYears: number,
  maxLen = 250,
): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  const addPart = (p: string): void => {
    const clean = p.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    parts.push(clean);
  };

  // Core role positioning from resume
  if (/azure\s+cloud\s+platform\s+engineer/i.test(resumeProfile.rawText)) {
    addPart("Azure Cloud Platform Engineer");
  }
  if (/infrastructure\s+architect/i.test(resumeProfile.rawText)) {
    addPart("Infrastructure Architect");
  }
  for (const r of resumeProfile.roleTerms.slice(0, 3)) {
    addPart(r.replace(/\bdevops\b/gi, "DevOps").replace(/\bdevsecops\b/gi, "DevSecOps").replace(/\bazure\b/gi, "Azure"));
  }
  if (parts.length === 0) addPart("Azure Cloud Platform & DevSecOps Engineer");

  // Priority Azure, Terraform & DevSecOps recruiter keywords supported by resume
  for (const [re, label] of PRIORITY_RECRUITER_KEYWORDS) {
    if (re.test(resumeProfile.rawText)) {
      addPart(label);
    }
  }
  for (const sk of resumeProfile.skills) {
    addPart(sk);
  }

  const suffix = ` | ${experienceYears}+ Yrs`;
  let headline = "";
  for (const part of parts) {
    const candidate = headline ? `${headline} | ${part}` : part;
    if (candidate.length + suffix.length <= maxLen) {
      headline = candidate;
    }
  }
  if (!headline) {
    headline = `Azure Cloud Platform Engineer | Terraform | DevSecOps`;
  }
  return `${headline}${suffix}`.slice(0, maxLen);
}

export async function syncNaukriProfileFromResume(
  page: Page,
  resumeProfile: ResumeProfile,
  experienceYears: number,
): Promise<string[]> {
  const actions: string[] = [];
  await page.goto("https://www.naukri.com/mnjuser/profile", {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForTimeout(2500);

  // 1. Update Resume Headline from parsed resume role terms & recruiter keywords
  const hlEdit = page.locator("#lazyResumeHead .edit, .resumeHeadline .edit").first();
  if (await hlEdit.count()) {
    const headline = buildRecruiterHeadline(resumeProfile, experienceYears, 250);
    await hlEdit.click();
    await page.waitForTimeout(1200);
    const ta = page.locator("#resumeHeadlineTxt, textarea[placeholder*='headline']").first();
    if (await ta.count()) {
      await ta.fill(headline);
      await page.waitForTimeout(300);
      await page.getByRole("button", { name: /^Save$/i }).last().click();
      await page.waitForTimeout(2800);
      await page.locator(".ltLayer.open").waitFor({ state: "hidden", timeout: 5000 }).catch(() => {});
      actions.push(`Updated Naukri Resume Headline: ${headline}`);
      log(`Naukri Resume Headline updated from resume.`);
    }
  }

  // 2. Sync missing Key Skills from parsed resume
  try {
    const ksEdit = page.locator("#lazyKeySkills .edit, .keySkills .edit").first();
    if (await ksEdit.count() && resumeProfile.skills.length > 0) {
      await ksEdit.click({ force: true });
      await page.waitForTimeout(1200);
      const inp = page.locator("#keySkillSugg, input[placeholder*='skill']").first();
      if (await inp.count()) {
        const added: string[] = [];
        for (const sk of resumeProfile.skills.slice(0, 8)) {
          await inp.fill(sk);
          await page.waitForTimeout(600);
          const opt = page.locator(".sugCont .Sbtn, .dropDownPrimary li").first();
          if (await opt.count()) {
            await opt.click().catch(() => {});
            added.push(sk);
          }
          await page.waitForTimeout(250);
        }
        await page.locator("#saveKeySkills, button:has-text('Save')").last().click();
        await page.waitForTimeout(1800);
        actions.push(
          added.length > 0
            ? `Synced Key Skills on Naukri: ${added.join(", ")}`
            : "Verified Key Skills section on Naukri",
        );
        log(`Naukri Key Skills synced (${added.length} matched).`);
      }
    }
  } catch {
    actions.push("Key Skills section skipped (modal overlay active)");
  }

  return actions;
}
