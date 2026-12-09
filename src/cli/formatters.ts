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
  blue: useColor ? "\x1b[34m" : "",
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
  console.log("   ____    _    ____      _         _        ");
  console.log("  / ___|  / \\  |  _ \\    / \\  _   _| |_ ___  ");
  console.log(" | |     / _ \\ | |_) |  / _ \\| | | | __/ _ \\ ");
  console.log(" | |___ / ___ \\|  _ <  / ___ \\ |_| | || (_) |");
  console.log("  \\____/_/   \\_\\_| \\_\\/_/   \\_\\__,_|\\__\\___/ ");
  console.log(`${c.reset}`);
  console.log(
    `${c.bold}CARAuto — Career Automation${c.reset} ${c.dim}v${version}${c.reset}`,
  );
  console.log(
    `${c.dim}Created by Sanjeev Singh · https://github.com/sanjiivsingh/naukri-career-automation${c.reset}\n`,
  );
}

export function printAbout(version: string): void {
  printWelcomeBanner(version);
  console.log("Product   : CARAuto — Career Automation");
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
  carauto setup                 Interactive setup wizard (profile, credentials, browser, schedule)
  carauto run --mode semi       Semi-Automation: review profile, answer unknown questions interactively
  carauto run --mode full       Full-Automation: unattended run using saved profile & limits
  carauto status                Show active/paused state, schedule, resume, and application counts

Profile & Resume:
  carauto profile show          Show candidate profile fields with provenance
  carauto profile edit          Interactively edit confirmed profile fields
  carauto profile audit         Audit field provenance (CONFIRMED / EXTRACTED / INFERRED / UNKNOWN)
  carauto resume list           List PDFs in resume directory
  carauto resume select         Select active resume PDF when multiple exist
  carauto resume validate       Validate and standardize selected resume filename
  carauto resume status         Show current resume status
  carauto resume refresh        Upload/refresh selected resume on Naukri & LinkedIn

Jobs & Applications:
  carauto jobs search           Search & rank matching jobs (dry-run)
  carauto applications list     List tracked applications
  carauto applications report   Send daily digest report email

Schedule & Maintenance:
  carauto pause | resume | stop Control recurring OS schedule
  carauto doctor                Check runtime, browser, storage, and credentials
  carauto verify                Verify configuration, resume, and Chromium readiness
  carauto update                Check/install latest GitHub Release binary
  carauto --about               Show author and product information
  carauto --version             Show version
  carauto --help                Show this help
`);
}
