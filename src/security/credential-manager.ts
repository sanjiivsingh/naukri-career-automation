import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { atomicWriteJson, readJsonSafe } from "../storage/atomic-writer.js";

const KEYCHAIN_SERVICE = "carauto";

export type SecretKey =
  | "NAUKRI_USERNAME"
  | "NAUKRI_PASSWORD"
  | "RESEND_API_KEY"
  | "SMTP_PASS"
  | "REPORT_EMAIL";

export function maskSecret(value: string | undefined): string {
  if (!value) return "(not set)";
  if (value.length <= 4) return "****";
  return `${value.slice(0, 2)}****${value.slice(-2)}`;
}

export function maskCompletely(value: string | undefined): string {
  if (!value) return "(not set)";
  return "********";
}

function getFallbackKey(): Buffer {
  const seed = `${os.hostname()}:${os.userInfo().username}:CARAuto-v3`;
  return crypto.createHash("sha256").update(seed).digest();
}

function encryptFallback(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getFallbackKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${enc.toString("hex")}`;
}

function decryptFallback(payload: string): string | null {
  try {
    const [ivHex, tagHex, dataHex] = payload.split(":");
    if (!ivHex || !tagHex || !dataHex) return null;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getFallbackKey(),
      Buffer.from(ivHex, "hex"),
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return dec.toString("utf8");
  } catch {
    return null;
  }
}

function tryMacKeychainSet(key: string, value: string): boolean {
  try {
    execFileSync(
      "security",
      ["add-generic-password", "-U", "-a", key, "-s", KEYCHAIN_SERVICE, "-w", value],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    return true;
  } catch {
    return false;
  }
}

function tryMacKeychainGet(key: string): string | null {
  try {
    return execFileSync(
      "security",
      ["find-generic-password", "-a", key, "-s", KEYCHAIN_SERVICE, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  } catch {
    return null;
  }
}

function tryWindowsDpapiEncrypt(value: string): string | null {
  try {
    const script =
      "$s = ConvertTo-SecureString -String $env:CARAUTO_SECRET_IN -AsPlainText -Force; " +
      "ConvertFrom-SecureString -SecureString $s";
    return execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
      encoding: "utf8",
      env: { ...process.env, CARAUTO_SECRET_IN: value },
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
}

function tryWindowsDpapiDecrypt(encrypted: string): string | null {
  try {
    const script =
      "$s = ConvertTo-SecureString -String $env:CARAUTO_SECRET_IN; " +
      "$b = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); " +
      "[System.Runtime.InteropServices.Marshal]::PtrToStringAuto($b)";
    return execFileSync("powershell.exe", ["-NoProfile", "-Command", script], {
      encoding: "utf8",
      env: { ...process.env, CARAUTO_SECRET_IN: encrypted },
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
}

export class CredentialManager {
  private readonly storePath: string;

  constructor(configDir: string) {
    this.storePath = path.join(configDir, "credentials.enc.json");
  }

  async setSecret(key: SecretKey, value: string): Promise<string> {
    if (!value) return "skipped";

    if (process.platform === "darwin" && tryMacKeychainSet(key, value)) {
      return "macOS Keychain";
    }

    const store = await readJsonSafe<Record<string, { kind: string; data: string }>>(
      this.storePath,
      {},
    );

    if (process.platform === "win32") {
      const dpapi = tryWindowsDpapiEncrypt(value);
      if (dpapi) {
        store[key] = { kind: "dpapi", data: dpapi };
        await atomicWriteJson(this.storePath, store, 0o600);
        return "Windows DPAPI";
      }
    }

    store[key] = { kind: "aes256", data: encryptFallback(value) };
    await atomicWriteJson(this.storePath, store, 0o600);
    return "encrypted local store";
  }

  async getSecret(key: SecretKey): Promise<string | null> {
    const envVal = process.env[key]?.trim();
    if (envVal) return envVal;

    if (process.platform === "darwin") {
      const kc = tryMacKeychainGet(key);
      if (kc) return kc;
    }

    if (!existsSync(this.storePath)) return null;
    const store = await readJsonSafe<Record<string, { kind: string; data: string }>>(
      this.storePath,
      {},
    );
    const entry = store[key];
    if (!entry) return null;

    if (entry.kind === "dpapi" && process.platform === "win32") {
      return tryWindowsDpapiDecrypt(entry.data);
    }
    if (entry.kind === "aes256") {
      return decryptFallback(entry.data);
    }
    return null;
  }
}
