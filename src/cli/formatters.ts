const useColor =
  !process.env.NO_COLOR &&
  Boolean(process.stdout.isTTY) &&
  process.env.TERM !== "dumb";

const c = {
  reset: useColor ? "\x1b[0m" : "",
  bold: useColor ? "\x1b[1m" : "",
  dim: useColor ? "\x1b[2m" : "",
  cyan: useColor ? "\x1b[36m" : "",
  green: useColor ? "\x1b[32m" : "",
  yellow: useColor ? "\x1b[33m" : "",
  red: useColor ? "\x1b[31m" : "",
};

export function ok(msg: string): void {
  console.log(`${c.green}[PASS]${c.reset} ${msg}`);
}

export function warn(msg: string): void {
  console.log(`${c.yellow}[WARN]${c.reset} ${msg}`);
}

export function fail(msg: string): void {
  console.error(`${c.red}[FAIL]${c.reset} ${msg}`);
}

export function heading(title: string): void {
  console.log(`\n${c.bold}${c.cyan}=== ${title} ===${c.reset}`);
}

export function printWelcomeBanner(version: string): void {
  console.log(`${c.bold}${c.cyan}`);
  console.log("   ___ __ _ _ __ __ _ _   _| |_ ___  ");
  console.log("  / __/ _` | '__/ _` | | | | __/ _ \\ ");
  console.log(" | (_| (_| | | | (_| | |_| | || (_) |");
  console.log("  \\___\\__,_|_|  \\__,_|\\__,_|\\__\\___/ ");
  console.log(`${c.reset}`);
  console.log(
    `${c.bold}carauto${c.reset} ${c.dim}v${version} — your career. on autopilot.${c.reset}`,
  );
  console.log(
    `${c.dim}Created by Sanjeev Singh · https://github.com/sanjiivsingh/naukri-career-automation${c.reset}\n`,
  );
}

export function printAbout(version: string): void {
  printWelcomeBanner(version);
  console.log("Product   : carauto — your career. on autopilot.");
  console.log("Version   : " + version);
  console.log("Author    : Sanjeev Singh");
  console.log("GitHub    : https://github.com/sanjiivsingh");
  console.log("Repository: https://github.com/sanjiivsingh/naukri-career-automation");
  console.log("License   : MIT (Free & Open Source — no subscriptions or paywalls)");
}

export function printHelp(): void {
  console.log(`
Usage: carauto <command> [options]

Core Commands:
  carauto setup                 Interactive setup (credentials, resume, preferences, schedule)
  carauto run [semi|full]       Run automation in Semi or Full mode (prompts if omitted)
  carauto sched [status|enable|disable|set]
                                Configure or manage recurring schedule
  carauto status                Show active/paused state, schedule, resume, and counts
  carauto stop                  Pause automation and disable scheduled runs
  carauto help                  Show this help message

Useful Commands:
  carauto profile [show|edit|defaults|remote|answer|audit]
                                View/edit profile, remote countries, screening defaults, or answer questions
  carauto resumes [list|select|add|validate|status|refresh]
                                Manage, import, and standardize resume PDFs
  carauto jobs                  Search and rank matching jobs (dry-run)
  carauto apps                  List tracked job applications
  carauto report                Send daily digest report email
  carauto linkedin-login        Sign in to LinkedIn once to save session
  carauto doctor                Diagnose runtime, browser, paths, and credentials
  carauto verify                Verify configuration, resume, and Chromium readiness
  carauto update                Check and install latest GitHub Release binary
  carauto now                   Trigger an immediate Full-Automation run
  carauto about                 Show product and creator information
  carauto --version             Show version
`);
}
