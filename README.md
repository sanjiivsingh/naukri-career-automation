<p align="center">
  <img src="assets/banner.jpg" alt="Naukri Career Automation" width="100%" />
</p>

<p align="center">
  <img src="assets/logo.png" alt="Naukri Career Automation Logo" width="72" />
</p>

# CARAuto — Career Automation (`carauto`)

[![Cross-Platform CI](https://github.com/sanjiivsingh/naukri-career-automation/actions/workflows/ci.yml/badge.svg)](https://github.com/sanjiivsingh/naukri-career-automation/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Created by Sanjeev Singh** · [GitHub](https://github.com/sanjiivsingh) · [Repository](https://github.com/sanjiivsingh/naukri-career-automation)

Cross-platform (**Windows, macOS, Linux**) local-first intelligent job application assistant with **Semi-Automation** (`carauto run --mode semi`) and **Full-Automation** (`carauto run --mode full`) modes for **Naukri** and **LinkedIn**—including safe resume standardization (`firstname_lastname_role_date.pdf`), 5-factor explainable ATS scoring, OS keychain credential storage, live market trend analysis, and Resend/SMTP email digests.

> **Documentation:** [Architecture](docs/ARCHITECTURE.md) · [Installation Guide](docs/INSTALLATION.md) · [Migration Guide (v2 → CARAuto)](docs/MIGRATION_GUIDE.md) · [How It Works](docs/HOW_IT_WORKS.md) · [Roadmap](docs/IMPLEMENTATION_ROADMAP.md)

---

## Step-by-Step Setup Guide

### Step 1: Prerequisites
Install **Node.js 22+** (which includes `npm`) and **Git**:
- **macOS**: `brew install node git` (or download from [nodejs.org](https://nodejs.org))
- **Windows**: Install Node.js LTS from [nodejs.org](https://nodejs.org) and Git from [git-scm.com](https://git-scm.com)

### Step 2: Clone & Install Dependencies
```bash
git clone https://github.com/sanjiivsingh/naukri-career-automation.git
cd naukri-career-automation
npm install
```

### Step 3: Add Your Resume PDF
1. Place **ONLY your single `.pdf` resume** (under `300 KiB`) inside the `resume/` folder.
   - **Important Warning**: Keep **only one** `.pdf` in `resume/`. If multiple PDFs are found, the tool warns you, keeps the most recent PDF, and **deletes older PDFs** automatically before renaming.
   - `resume/*.pdf` is gitignored, so your resume stays private on your machine.
   - Whatever your original filename is (e.g., `my_cv_final.pdf`), on the first run it is automatically renamed to `FirstName_LastName_Role_YYYY-MM-DD.pdf` using the name and role detected from your resume (or Naukri profile).

### Step 4: Run the Interactive Setup Wizard
```bash
npm run setup
```
The wizard will ask you for:
1. **Naukri Email / Username & Password** (saved locally in `.env` with `0600` permissions; never committed).
2. **Report Email & Resend API Key** *(optional, recommended)*:
   - Create your own free account at [resend.com](https://resend.com) using the **same email address** where you want reports delivered, and generate an API key (`re_...`).
   - *(Resend's free `onboarding@resend.dev` sender only delivers to the email that owns that API key unless you verify a custom domain. Leave it blank if you want to skip email reports or use SMTP instead.)*
3. **Job Keywords, Locations, & Years of Experience** (press Enter to accept defaults).
4. **Playwright Chromium** installation (confirm `Y`).
5. **Automatic OS Schedule (Runs on Restart + Twice Daily)**: Registers a background job that runs **on system startup/login** (so even if your PC was off at a scheduled time, it still runs once you turn it on) **plus** at `09:00` and `21:00`:
   - **macOS**: `launchd` (`~/Library/LaunchAgents/com.naukri-career-automation.plist` — `RunAtLoad`, hourly check, `09:00`/`21:00`)
   - **Windows**: Task Scheduler (`NaukriCareerAutomation-OnLogon`, `NaukriCareerAutomation-AM`, `NaukriCareerAutomation-PM`)
   - **Linux**: User `crontab` (`@reboot` + `0 9,21 * * *`)

### Step 5: One-Time LinkedIn Login (Optional)
If you also want LinkedIn resume sync and Easy Apply:
```bash
npm run linkedin:login
```
Sign in to LinkedIn in the browser window that opens (complete any 2FA), then **close that browser window**. Your session is saved locally and reused automatically on future runs.

### Step 6: Verify Everything & Test Safely
Run the built-in health check to confirm Chromium, `.env`, your resume PDF, and the OS scheduler are all ready:
```bash
npm run verify
```
Then run a safe end-to-end dry run (logs in, parses your resume, and scores matching jobs **without clicking final Submit/Apply**):
```bash
npm run dry-run
```

### Step 7: Check Status Anytime
```bash
npm run status
```

---

## How to Stop When You Get a Job

### Option 1: One-command full stop (macOS, Windows, Linux)
```bash
npm run stop
```
Creates a `PAUSED` flag and unloads/removes the twice-daily OS background schedule.

To turn it back on later:
```bash
npm run resume-schedule
```

### Option 2: `.env` toggles
- Stop everything immediately: `AUTOMATION_ENABLED=false`
- Stop only Naukri job applications (keep resume refresh): `AUTO_APPLY_ENABLED=false`
- Stop only LinkedIn: `LINKEDIN_ENABLED=false`

---

## What the Application Does Automatically
1. **Daily Resume Refresh (Naukri)**: Date-stamps your single `.pdf` in `resume/` and uploads it to Naukri once per day.
2. **Resume-Driven Matching**: Extracts skills from your PDF and scores jobs (`0–100`), filtering strictly to jobs posted within the last **15 days** (`JOB_FRESHNESS_DAYS=15`), including DevOps, DevSecOps, Cloud, Platform, Freelance, and Contract roles.
3. **Smart Screening Box Auto-Fill**: Automatically fills relevant **years of experience** (`EXPERIENCE_YEARS`), **notice period** (`NOTICE_PERIOD_DAYS`), and matching skill Yes/No prompts; skips external company-site redirects and unknown custom questionnaires safely.
4. **Minimized Browser + Auto-Geolocation**: Runs Chromium minimized (`BROWSER_MINIMIZED=true`) so it does not steal focus, and automatically grants browser location permissions.
5. **Twice-Daily Email Summary**: Emails your `REPORT_EMAIL` after each AM/PM run with the number of jobs applied today and links to each job.

---

## Commands Reference

| Command | Purpose |
| :--- | :--- |
| `npm run setup` | Interactive cross-platform setup wizard |
| `npm run linkedin:login` | One-time LinkedIn sign-in (2FA supported) |
| `npm run dry-run` | Safe test run without submitting applications |
| `npm start` | Run one cycle manually |
| `npm run status` | Check Active/Paused state, OS schedule, and applied counts |
| `npm run verify` | Verify Node.js, Chromium binary, `.env`, resume PDF, and OS schedule |
| `npm run stop` | Pause automation and remove OS schedule |
| `npm run resume-schedule` | Re-enable twice-daily OS schedule |
| `npm run typecheck` | Run TypeScript type checking |
| `npm test` | Run unit tests |

---

## Configuration (`.env`)

| Variable | Default | Description |
| :--- | :--- | :--- |
| `NAUKRI_USERNAME` | — | Naukri login email/username |
| `NAUKRI_PASSWORD` | — | Naukri password |
| `AUTOMATION_ENABLED` | `true` | Master kill switch (`false` exits immediately) |
| `RESUME_UPDATE_ENABLED` | `true` | Enable/disable daily resume upload |
| `AUTO_APPLY_ENABLED` | `true` | Enable/disable Naukri job applications |
| `LINKEDIN_ENABLED` | `true` | Enable/disable LinkedIn resume sync and Easy Apply |
| `DRY_RUN` | `false` | If `true`, searches and scores without submitting |
| `HEADLESS` | `false` | Run Chromium visibly (`false`) or headless (`true`) |
| `BROWSER_MINIMIZED` | `true` | Minimize Chromium so it does not steal focus |
| `MAX_RESUME_KB` | `300` | Maximum allowed PDF size in KiB |
| `JOB_KEYWORDS` | `DevSecOps,DevOps,Cloud Engineer,Azure DevOps,Platform Engineer,Freelance DevOps,Contract DevOps` | Comma-separated search queries |
| `JOB_LOCATIONS` | `Bengaluru,Pune,Hyderabad,Delhi NCR,Remote` | Preferred locations |
| `EXPERIENCE_YEARS` | `5` | Relevant years of experience for search and screening forms |
| `TOTAL_EXPERIENCE_YEARS` | `5` | Total years of experience for screening forms |
| `NOTICE_PERIOD_DAYS` | `0` | Notice period in days (`0` = immediate joiner) |
| `CURRENT_CTC` | — | Optional current CTC (e.g., `15 LPA`) for screening forms |
| `EXPECTED_CTC` | — | Optional expected CTC (e.g., `20 LPA`) for screening forms |
| `CURRENT_LOCATION` | — | Optional current city for screening forms |
| `HIGHEST_QUALIFICATION` | — | Optional degree (e.g., `BCA`, `B.Tech`, `MCA`) |
| `WILLING_TO_RELOCATE` | `true` | Auto-answer relocation/office prompts |
| `HOLDING_OFFER` | `false` | Auto-answer offer-in-hand prompts |
| `JOB_FRESHNESS_DAYS` | `15` | Only consider jobs posted within N days |
| `MAX_APPLIES_PER_DAY` | `10` | Maximum Naukri applications per day |
| `MIN_MATCH_SCORE` | `30` | Minimum ATS match score (0–100, recommended `> 25`) |
| `LINKEDIN_LOCATION` | `India` | Location filter for LinkedIn job search |
| `LINKEDIN_MAX_APPLIES_PER_DAY` | `5` | Maximum LinkedIn Easy Apply submissions per day |
| `REPORT_EMAIL` | — | Email address for twice-daily reports |
| `RESEND_API_KEY` | — | Resend API key (recommended; no Gmail App Password needed) |
| `RESEND_FROM` | `Career Automation <onboarding@resend.dev>` | Sender address for Resend |
| `SMTP_HOST` | `smtp.gmail.com` | Optional SMTP fallback host |
| `SMTP_PORT` | `465` | Optional SMTP fallback port |
| `SMTP_USER` | `REPORT_EMAIL` | Optional SMTP fallback username |
| `SMTP_PASS` | — | Optional SMTP / Gmail App Password |

---

## License

Licensed under the [MIT License](LICENSE) &copy; 2026 Sanjeev Kumar Singh.
