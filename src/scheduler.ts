import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const MAC_PLIST_LABEL = "com.naukri-career-automation";
const LEGACY_MAC_LABELS: string[] = ["com.applyflow"];

function getMacPlistPath(label = MAC_PLIST_LABEL): string {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${label}.plist`);
}

function getMacLogDir(): string {
  return path.join(os.homedir(), "Library", "Logs");
}

function getWinRunnerPath(stateDir: string): string {
  return path.join(stateDir, "run-automation.cmd");
}

function runQuiet(cmd: string, args: string[]): { ok: boolean; stdout: string } {
  try {
    const stdout = execFileSync(cmd, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, stdout };
  } catch {
    return { ok: false, stdout: "" };
  }
}

export async function enableSchedule(
  projectDir: string,
  stateDir: string,
): Promise<string> {
  await mkdir(stateDir, { recursive: true });

  if (process.platform === "darwin") {
    const launchAgentsDir = path.join(os.homedir(), "Library", "LaunchAgents");
    const logDir = getMacLogDir();
    await mkdir(launchAgentsDir, { recursive: true });
    await mkdir(logDir, { recursive: true });

    for (const legacy of LEGACY_MAC_LABELS) {
      const legacyPath = getMacPlistPath(legacy);
      if (existsSync(legacyPath)) {
        runQuiet("launchctl", ["unload", legacyPath]);
      }
    }

    const plistPath = getMacPlistPath();
    const tsxBin = path.join(projectDir, "node_modules", ".bin", "tsx");
    const nodePath = process.execPath;
    const entryFile = path.join(projectDir, "src", "index.ts");
    const pathEnv = process.env.PATH || "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

    const plistContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${MAC_PLIST_LABEL}</string>

    <key>WorkingDirectory</key>
    <string>${projectDir}</string>

    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>${path.dirname(nodePath)}:${pathEnv}</string>
    </dict>

    <key>ProgramArguments</key>
    <array>
        <string>${existsSync(tsxBin) ? tsxBin : nodePath}</string>
        <string>${entryFile}</string>
    </array>

    <key>RunAtLoad</key>
    <true/>

    <key>StartInterval</key>
    <integer>3600</integer>

    <key>StartCalendarInterval</key>
    <array>
        <dict>
            <key>Hour</key>
            <integer>9</integer>
            <key>Minute</key>
            <integer>0</integer>
        </dict>
        <dict>
            <key>Hour</key>
            <integer>21</integer>
            <key>Minute</key>
            <integer>0</integer>
        </dict>
    </array>

    <key>StandardOutPath</key>
    <string>${path.join(logDir, "naukri-career-automation.log")}</string>

    <key>StandardErrorPath</key>
    <string>${path.join(logDir, "naukri-career-automation-error.log")}</string>
</dict>
</plist>
`;

    await writeFile(plistPath, plistContent, "utf8");
    runQuiet("launchctl", ["unload", plistPath]);
    execFileSync("launchctl", ["load", plistPath]);
    return `macOS LaunchAgent loaded (${plistPath}) — runs at login, hourly check, and 09:00/21:00.`;
  }

  if (process.platform === "win32") {
    const runnerPath = getWinRunnerPath(stateDir);
    const logPath = path.join(stateDir, "automation.log");
    const cmdContent = `@echo off\r\ncd /d "${projectDir}"\r\ncall npm start >> "${logPath}" 2>&1\r\n`;
    await writeFile(runnerPath, cmdContent, "utf8");

    execFileSync("schtasks", [
      "/Create",
      "/F",
      "/TN",
      "NaukriCareerAutomation-OnLogon",
      "/SC",
      "ONLOGON",
      "/TR",
      `"${runnerPath}"`,
    ]);
    execFileSync("schtasks", [
      "/Create",
      "/F",
      "/TN",
      "NaukriCareerAutomation-AM",
      "/SC",
      "DAILY",
      "/ST",
      "09:00",
      "/TR",
      `"${runnerPath}"`,
    ]);
    execFileSync("schtasks", [
      "/Create",
      "/F",
      "/TN",
      "NaukriCareerAutomation-PM",
      "/SC",
      "DAILY",
      "/ST",
      "21:00",
      "/TR",
      `"${runnerPath}"`,
    ]);
    return "Windows Task Scheduler tasks created (OnLogon + AM 09:00 + PM 21:00).";
  }

  // Linux crontab fallback
  const existing = runQuiet("crontab", ["-l"]).stdout;
  const filtered = existing
    .split("\n")
    .filter((line) => line.trim() && !line.includes("naukri-career-automation"));
  const logPath = path.join(stateDir, "automation.log");
  filtered.push(
    `@reboot cd "${projectDir}" && npm start >> "${logPath}" 2>&1 # naukri-career-automation`,
  );
  filtered.push(
    `0 9,21 * * * cd "${projectDir}" && npm start >> "${logPath}" 2>&1 # naukri-career-automation`,
  );
  execFileSync("crontab", ["-"], { input: `${filtered.join("\n")}\n` });
  return "Linux crontab updated (runs on reboot and twice daily at 09:00 and 21:00).";
}

export async function disableSchedule(): Promise<string> {
  if (process.platform === "darwin") {
    for (const label of [MAC_PLIST_LABEL, ...LEGACY_MAC_LABELS]) {
      const plistPath = getMacPlistPath(label);
      if (existsSync(plistPath)) {
        runQuiet("launchctl", ["unload", plistPath]);
      }
    }
    return "macOS LaunchAgent unloaded.";
  }

  if (process.platform === "win32") {
    runQuiet("schtasks", ["/Delete", "/F", "/TN", "NaukriCareerAutomation-OnLogon"]);
    runQuiet("schtasks", ["/Delete", "/F", "/TN", "NaukriCareerAutomation-AM"]);
    runQuiet("schtasks", ["/Delete", "/F", "/TN", "NaukriCareerAutomation-PM"]);
    return "Windows scheduled tasks removed.";
  }

  const existing = runQuiet("crontab", ["-l"]).stdout;
  if (existing) {
    const filtered = existing
      .split("\n")
      .filter((line) => line.trim() && !line.includes("naukri-career-automation"));
    execFileSync("crontab", ["-"], {
      input: filtered.length ? `${filtered.join("\n")}\n` : "",
    });
  }
  return "Linux crontab entry removed.";
}

export function isScheduleActive(): boolean {
  if (process.platform === "darwin") {
    const res = runQuiet("launchctl", ["list"]);
    return res.stdout.includes(MAC_PLIST_LABEL);
  }
  if (process.platform === "win32") {
    return runQuiet("schtasks", ["/Query", "/TN", "NaukriCareerAutomation-AM"]).ok;
  }
  const res = runQuiet("crontab", ["-l"]);
  return res.stdout.includes("naukri-career-automation");
}

export async function removePauseFlag(stateDir: string): Promise<void> {
  await unlink(path.join(stateDir, "PAUSED")).catch(() => {});
}
