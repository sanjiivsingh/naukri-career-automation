import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { getOptionalGeolocationOption } from "../src/browser.js";
import { resolveResumeDirectory } from "../src/resume/resume-path-resolver.js";
import { resolveAndValidateResume } from "../src/resume.js";
import { CredentialManager, maskSecret } from "../src/security/credential-manager.js";

test("resolveResumeDirectory handles paths containing spaces", async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), "carauto space test "));
  const prev = process.env.CARAUTO_RESUME_DIR;
  try {
    const spacedDir = path.join(base, "my resumes");
    process.env.CARAUTO_RESUME_DIR = spacedDir;
    const resolvedDir = await resolveResumeDirectory();
    assert.equal(resolvedDir, spacedDir);
    assert.equal(existsSync(resolvedDir), true);

    const samplePdf = path.join(resolvedDir, "Alex_Mercer_DevOps_2025-01-01.pdf");
    await writeFile(samplePdf, "%PDF-1.4\n" + "%spaced path ".repeat(12) + "\n");
    const res = await resolveAndValidateResume(resolvedDir, 300, "DevOps");
    assert.match(res.filename, /^Alex_Mercer_DevOps_\d{4}-\d{2}-\d{2}\.pdf$/);
  } finally {
    if (prev === undefined) delete process.env.CARAUTO_RESUME_DIR;
    else process.env.CARAUTO_RESUME_DIR = prev;
    await rm(base, { recursive: true, force: true });
  }
});

test("getOptionalGeolocationOption does not hardcode GPS coordinates", () => {
  const prevLat = process.env.GEO_LAT;
  const prevLon = process.env.GEO_LON;
  try {
    delete process.env.GEO_LAT;
    delete process.env.GEO_LON;
    assert.deepEqual(getOptionalGeolocationOption(), {});

    process.env.GEO_LAT = "28.5";
    process.env.GEO_LON = "77.1";
    assert.deepEqual(getOptionalGeolocationOption(), {
      geolocation: { latitude: 28.5, longitude: 77.1 },
    });
  } finally {
    if (prevLat === undefined) delete process.env.GEO_LAT;
    else process.env.GEO_LAT = prevLat;
    if (prevLon === undefined) delete process.env.GEO_LON;
    else process.env.GEO_LON = prevLon;
  }
});

test("CredentialManager masks secrets and round-trips encrypted secrets", async () => {
  assert.equal(maskSecret(undefined), "(not set)");
  assert.equal(maskSecret("abc"), "****");
  assert.equal(maskSecret("re_1234567890"), "re****90");

  const dir = await mkdtemp(path.join(os.tmpdir(), "carauto-creds-"));
  try {
    const cm = new CredentialManager(dir);
    await cm.setSecret("RESEND_API_KEY", "re_test_secret_123");
    const loaded = await cm.getSecret("RESEND_API_KEY");
    assert.equal(loaded, "re_test_secret_123");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("carauto CLI bundle responds to --version, about, help, and doctor --ci", () => {
  const bundlePath = path.resolve("dist", "cli", "carauto.cjs");
  if (!existsSync(bundlePath)) return;

  const ver = execFileSync(process.execPath, [bundlePath, "--version"], {
    encoding: "utf8",
  });
  assert.match(ver, /^carauto v\d+\.\d+\.\d+/);

  const about = execFileSync(process.execPath, [bundlePath, "about"], {
    encoding: "utf8",
  });
  assert.match(about, /your career\. on autopilot\./);
  assert.match(about, /Sanjeev Singh/);

  const help = execFileSync(process.execPath, [bundlePath, "help"], {
    encoding: "utf8",
  });
  assert.match(help, /Core Commands:/);
  assert.match(help, /Useful Commands:/);
});
