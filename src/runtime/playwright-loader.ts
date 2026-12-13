import { existsSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { BrowserType } from "playwright";
import { getAppDataRoot } from "../storage/storage-manager.js";

export function getPlaywrightSearchDirs(projectDir = process.cwd()): string[] {
  const dirs = new Set<string>();
  dirs.add(path.join(projectDir, "node_modules", "playwright"));

  if (typeof __dirname !== "undefined") {
    dirs.add(path.resolve(__dirname, "..", "node_modules", "playwright"));
    dirs.add(path.resolve(__dirname, "..", "..", "node_modules", "playwright"));
  }

  if (process.argv[1]) {
    try {
      const realEntry = realpathSync(process.argv[1]);
      const entryDir = path.dirname(realEntry);
      dirs.add(path.resolve(entryDir, "..", "node_modules", "playwright"));
      dirs.add(path.resolve(entryDir, "..", "..", "node_modules", "playwright"));
    } catch {
      // ignore invalid argv[1]
    }
  }

  const execDir = path.dirname(process.execPath);
  dirs.add(path.join(execDir, "node_modules", "playwright"));
  dirs.add(path.join(execDir, "..", "node_modules", "playwright"));
  dirs.add(path.join(getAppDataRoot(), "runtime", "node_modules", "playwright"));

  return [...dirs];
}

export function getChromium(): BrowserType {
  for (const candidate of getPlaywrightSearchDirs()) {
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
