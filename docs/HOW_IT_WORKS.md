# How Naukri Career Automation Works

## 1. Twice-Daily Cross-Platform Execution (`src/scheduler.ts` + `src/cli.ts`)

1. `npm run setup` configures `.env` and registers a native OS schedule for **09:00 (AM)** and **21:00 (PM)**:
   - **macOS**: `launchd` (`~/Library/LaunchAgents/com.naukri-career-automation.plist`)
   - **Windows**: Task Scheduler (`NaukriCareerAutomation-AM` & `NaukriCareerAutomation-PM`)
   - **Linux**: User `crontab`
2. Each run checks `~/.local/state/naukri-career-automation` (or `%LOCALAPPDATA%\naukri-career-automation` on Windows) for:
   - `PAUSED` flag -> exits `0` immediately if stopped.
   - Daily resume marker (`resume-YYYY-MM-DD.success`) -> uploads resume once per day.
   - Slot markers (`apply-YYYY-MM-DD-am.success` / `pm`, `linkedin-YYYY-MM-DD-am.success` / `pm`) -> runs job applications twice daily (AM & PM) while respecting daily caps.
3. At the end of each run, `src/mailer.ts` emails a summary report to `REPORT_EMAIL` via `nodemailer`.

---

## 2. Dynamic Resume Handling (`src/resume.ts` + `src/resume-parser.ts`)

- **Single-PDF Auto-Discovery**: `resolveAndValidateResume()` scans `resume/` for a single `.pdf` file. Keeping only one PDF in `resume/` means you can swap in a newer resume anytime without touching code.
- **Date Stamping**: Any trailing `_YYYY-MM-DD` suffix is stripped and replaced with today's date (`Name_2026-12-09.pdf`), ensuring Naukri treats each daily upload as a fresh file.
- **Validation**: Verifies file existence, non-zero size, `<= MAX_RESUME_KB`, and `%PDF-` magic header.
- **Skill Extraction**: `parseResumePdf()` extracts text from the PDF via `unpdf` and builds a `ResumeProfile` containing detected technical skills (e.g., `azure`, `terraform`, `devsecops`, `devops`, `kubernetes`, `aks`, `docker`, `github actions`, `checkov`, `trivy`, `sonarqube`, etc.) and role terms.

---

## 3. Resume-Matched Job Search & Auto-Apply (`src/apply-jobs.ts` + `src/job-matcher.ts`)

Using the **same authenticated Playwright session** right after the resume upload:

1. **Search**: Queries Naukri for each keyword in `JOB_KEYWORDS` with `experience`, `jobAge`, and `l` (locations) parameters.
2. **Deduplication**: Checks `~/.local/state/naukri-career-automation/applied-jobs.json` by Naukri job ID so the script never re-processes or re-applies to a job from an earlier day.
3. **Scoring (`scoreJobMatch`)**:
   - Rejects unrelated titles (`intern`, `sales`, `bpo`, `recruiter`, etc.) and out-of-range experience requirements.
   - Scores up to 35 points for role title alignment (`DevSecOps`, `DevOps`, `Cloud Engineer`, `Platform Engineer`, `SRE`, etc.) and up to 65 points for skill overlap with your parsed resume.
   - Sorts eligible jobs highest-score first.
4. **Safe Application**:
   - Opens each top candidate in a new tab with randomized human-like delays (`humanDelay`).
   - Skips **Already Applied** jobs.
   - Skips **Apply on company site** external redirects (`skipped_external`).
   - Clicks direct **Apply** on Naukri:
     - If confirmation appears -> records `applied`.
     - If a multi-question chatbot/questionnaire modal opens -> closes the tab without submitting guessed answers and records `skipped_questionnaire`.
   - Stops as soon as `MAX_APPLIES_PER_DAY` is reached.

---

## 4. Security & Anti-Bot Safeguards (`src/browser.ts`)

- `checkSecurityChallenge()` inspects page text before login, on the profile page, during search, and on every job page. If Naukri presents a CAPTCHA, access-denied page, or unusual-activity check, the run **stops immediately** and saves a screenshot + metadata in `artifacts/failure.png` and `artifacts/failure.json` (never logging passwords or cookies).
- `DRY_RUN=true` lets you verify selectors, search results, and match scores without submitting any applications.

---

## 5. LinkedIn Sync & Easy Apply (`src/linkedin.ts` + `src/linkedin-login.ts`)

1. **One-Time Persistent Login (`npm run linkedin:login`)**: Opens Chromium using a persistent profile directory (`~/.local/state/naukri-career-automation/linkedin-profile`) so you can sign in once with 2FA. Daily runs reuse this session without storing your LinkedIn password in `.env`.
2. **Resume Sync**: Computes the SHA-256 hash of the PDF in `resume/`. Whenever the PDF changes, it uploads the new resume to `https://www.linkedin.com/jobs/application-settings/`.
3. **Past-Week Easy Apply**: Searches LinkedIn with `f_TPR=r604800` (past 7 days) and `f_AL=true` (Easy Apply only), scores matches against your parsed resume, deduplicates via `li:<jobId>` in `applied-jobs.json`, and submits simple Easy Apply modals up to `LINKEDIN_MAX_APPLIES_PER_DAY` (skipping multi-question forms).
