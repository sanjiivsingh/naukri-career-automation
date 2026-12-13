import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { BrowserType } from "playwright";

export function getChromium(): BrowserType {
  const candidates = [
    path.join(process.cwd(), "node_modules", "playwright"),
    path.join(path.dirname(process.execPath), "node_modules", "playwright"),
    path.join(path.dirname(process.execPath), "..", "node_modules", "playwright"),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      const req = createRequire(path.join(candidate, "package.json"));
      const pw = req(candidate) as { chromium: BrowserType };
      return pw.chromium;
    }
  }

  // Fallback to standard module resolution (works in normal Node / tsx)
  const req = createRequire(path.join(process.cwd(), "package.json"));
  const pw = req("playwright") as { chromium: BrowserType };
  return pw.chromium;
}
