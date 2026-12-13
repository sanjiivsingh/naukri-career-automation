import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type ScheduleKind =
  | "manual"
  | "once"
  | "twice"
  | "startup"
  | "startup_daily"
  | "custom";

export interface ScheduleOptions {
  kind: ScheduleKind;
  times: string[]; // e.g. ["09:00", "21:00"]
  daysOfWeek?: number[]; // 0=Sun..6=Sat (undefined = every day)
  timezone?: string;
}

const MAC_PLIST_LABEL = "com.carauto";
const LEGACY_MAC_LABELS: string[] = [
  "com.naukri-career-automation",
  "com.applyflow",
];

function getMacPlistPath(label = MAC_PLIST_LABEL): string {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${label}.plist`);
}

function getMacLogDir(): string {
  return path.join(os.homedir(), "Library", "Logs");
}

function getWinRunnerPath(stateDir: string): string {
  return path.join(stateDir, "run-carauto.cmd");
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

function parseTimeHHMM(hhmm: string): { hour: number; minute: number } {
  const [hStr, mStr] = hhmm.split(":");
  const hour = Math.max(0, Math.min(23, Number(hStr) || 9));
  const minute = Math.max(0, Math.min(59, Number(mStr) || 0));
  return { hour, minute };
}

function resolveRunnerCommand(projectDir: string): { cmd: string; args: string[] } {
  const exeName = path.basename(process.execPath).toLowerCase();
  // Standalone SEA binary
  if (exeName !== "node" && exeName !== "node.exe" && exeName !== "bun") {
    return { cmd: process.execPath, args: ["run", "full"] };
  }
  const builtCli = path.join(projectDir, "dist", "cli", "carauto.cjs");
  if (existsSync(builtCli)) {
    return { cmd: process.execPath, args: [builtCli, "run", "full"] };
  }
  const tsxBin = path.join(projectDir, "node_modules", ".bin", "tsx");
  const tsCli = path.join(projectDir, "src", "cli", "carauto.ts");
  return {
    cmd: existsSync(tsxBin) ? tsxBin : process.execPath,
    args: [tsCli, "run", "full"],
  };
}

export async function enableSchedule(
  projectDir: string,
  stateDir: string,
  options: ScheduleOptions = {
    kind: "startup_daily",
    times: ["09:00", "21:00"],
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
): Promise<string> {
  if (options.kind === "manual") {
    return disableSchedule();
  }

  await mkdir(stateDir, { recursive: true });
  const { cmd, args } = resolveRunnerCommand(projectDir);
  const runOnStartup =
    options.kind === "startup" || options.kind === "startup_daily";
  const times =
    options.kind === "startup"
      ? []
      : options.times.length > 0
        ? options.times
        : ["09:00"];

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
    const pathEnv = process.env.PATH || "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";
    const tz = options.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

    const calendarDicts: string[] = [];
    for (const t of times) {
      const { hour, minute } = parseTimeHHMM(t);
      if (options.daysOfWeek && options.daysOfWeek.length > 0) {
        for (const weekday of options.daysOfWeek) {
          calendarDicts.push(
            `        <dict>\n            <key>Weekday</key>\n            <integer>${weekday}</integer>\n            <key>Hour</key>\n            <integer>${hour}</integer>\n            <key>Minute</key>\n            <integer>${minute}</integer>\n        </dict>`,
          );
        }
      } else {
        calendarDicts.push(
          `        <dict>\n            <key>Hour</key>\n            <integer>${hour}</integer>\n            <key>Minute</key>\n            <integer>${minute}</integer>\n        </dict>`,
        );
      }
    }

    const calendarSection =
      calendarDicts.length > 0
        ? `    <key>StartCalendarInterval</key>\n    <array>\n${calendarDicts.join("\n")}\n    </array>\n`
        : "";

    const programArgsXml = [cmd, ...args]
      .map((a) => `        <string>${a}</string>`)
      .join("\n");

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
        <string>${path.dirname(process.execPath)}:${pathEnv}</string>
        <key>TZ</key>
        <string>${tz}</string>
    </dict>

    <key>ProgramArguments</key>
    <array>
${programArgsXml}
    </array>

    <key>RunAtLoad</key>
    <${runOnStartup ? "true" : "false"}/>

${calendarSection}
    <key>StandardOutPath</key>
    <string>${path.join(logDir, "carauto.log")}</string>

    <key>StandardErrorPath</key>
    <string>${path.join(logDir, "carauto-error.log")}</string>
</dict>
</plist>
`;

    await writeFile(plistPath, plistContent, "utf8");
    runQuiet("launchctl", ["unload", plistPath]);
    execFileSync("launchctl", ["load", plistPath]);
    return `macOS launchd loaded (${options.kind}: ${times.join(", ") || "startup"} | TZ=${tz}).`;
  }

  if (process.platform === "win32") {
    const runnerPath = getWinRunnerPath(stateDir);
    const logPath = path.join(stateDir, "carauto.log");
    const quotedArgs = args.map((a) => `"${a}"`).join(" ");
    const cmdContent = `@echo off\r\ncd /d "${projectDir}"\r\n"${cmd}" ${quotedArgs} >> "${logPath}" 2>&1\r\n`;
    await writeFile(runnerPath, cmdContent, "utf8");

    // Clean existing carauto tasks first
    await disableSchedule();

    if (runOnStartup) {
      execFileSync("schtasks", [
        "/Create",
        "/F",
        "/TN",
        "carauto-OnLogon",
        "/SC",
        "ONLOGON",
        "/TR",
        `"${runnerPath}"`,
      ]);
    }

    times.forEach((t, idx) => {
      const { hour, minute } = parseTimeHHMM(t);
      const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
      execFileSync("schtasks", [
        "/Create",
        "/F",
        "/TN",
        `carauto-Run${idx + 1}`,
        "/SC",
        "DAILY",
        "/ST",
        hhmm,
        "/TR",
        `"${runnerPath}"`,
      ]);
    });

    return `Windows Task Scheduler updated (${options.kind}: ${times.join(", ") || "on logon"}).`;
  }

  // Linux crontab
  const existing = runQuiet("crontab", ["-l"]).stdout;
  const filtered = existing
    .split("\n")
    .filter((line) => line.trim() && !line.includes("# carauto"));
  const logPath = path.join(stateDir, "carauto.log");
  const quotedCmd = `"${cmd}" ${args.map((a) => `"${a}"`).join(" ")}`;

  if (runOnStartup) {
    filtered.push(`@reboot cd "${projectDir}" && ${quotedCmd} >> "${logPath}" 2>&1 # carauto`);
  }
  const daysField =
    options.daysOfWeek && options.daysOfWeek.length > 0
      ? options.daysOfWeek.join(",")
      : "*";
  for (const t of times) {
    const { hour, minute } = parseTimeHHMM(t);
    filtered.push(
      `${minute} ${hour} * * ${daysField} cd "${projectDir}" && ${quotedCmd} >> "${logPath}" 2>&1 # carauto`,
    );
  }
  execFileSync("crontab", ["-"], { input: `${filtered.join("\n")}\n` });
  return `Linux crontab updated (${options.kind}: ${times.join(", ") || "reboot"}).`;
}

export async function disableSchedule(): Promise<string> {
  if (process.platform === "darwin") {
    for (const label of [MAC_PLIST_LABEL, ...LEGACY_MAC_LABELS]) {
      const plistPath = getMacPlistPath(label);
      if (existsSync(plistPath)) {
        runQuiet("launchctl", ["unload", plistPath]);
      }
    }
    return "macOS launchd schedule unloaded.";
  }

  if (process.platform === "win32") {
    for (const name of [
      "carauto-OnLogon",
      "carauto-Run1",
      "carauto-Run2",
      "carauto-Run3",
      "NaukriCareerAutomation-OnLogon",
      "NaukriCareerAutomation-AM",
      "NaukriCareerAutomation-PM",
    ]) {
      runQuiet("schtasks", ["/Delete", "/F", "/TN", name]);
    }
    return "Windows Task Scheduler tasks removed.";
  }

  const existing = runQuiet("crontab", ["-l"]).stdout;
  if (existing) {
    const filtered = existing
      .split("\n")
      .filter((line) => line.trim() && !line.includes("# carauto"));
    execFileSync("crontab", ["-"], {
      input: filtered.length ? `${filtered.join("\n")}\n` : "",
    });
  }
  return "Linux crontab entries removed.";
}

export function isScheduleActive(): boolean {
  if (process.platform === "darwin") {
    const res = runQuiet("launchctl", ["list"]);
    return res.stdout.includes(MAC_PLIST_LABEL);
  }
  if (process.platform === "win32") {
    return (
      runQuiet("schtasks", ["/Query", "/TN", "carauto-Run1"]).ok ||
      runQuiet("schtasks", ["/Query", "/TN", "carauto-OnLogon"]).ok
    );
  }
  const res = runQuiet("crontab", ["-l"]);
  return res.stdout.includes("# carauto");
}

export async function removePauseFlag(stateDir: string): Promise<void> {
  await unlink(path.join(stateDir, "PAUSED")).catch(() => {});
}
