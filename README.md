<p align="center">
  <img src="assets/banner.jpg" alt="carauto — your career. on autopilot." width="100%" />
</p>

<p align="center">
  <img src="assets/logo.png" alt="carauto logo" width="72" />
</p>

# carauto — your career. on autopilot.

[![Cross-Platform CI](https://github.com/sanjiivsingh/naukri-career-automation/actions/workflows/ci.yml/badge.svg)](https://github.com/sanjiivsingh/naukri-career-automation/actions/workflows/ci.yml)
[![Release Binaries](https://github.com/sanjiivsingh/naukri-career-automation/actions/workflows/release.yml/badge.svg)](https://github.com/sanjiivsingh/naukri-career-automation/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Created by Sanjeev Singh** · [GitHub](https://github.com/sanjiivsingh) · [Repository](https://github.com/sanjiivsingh/naukri-career-automation)

**carauto** is a free, local-first, cross-platform (**Windows, macOS, Linux**) job application assistant for **Naukri** and **LinkedIn**—with **Semi-Automation** and **Full-Automation** modes, safe resume standardization, 5-factor ATS scoring, OS keychain credential storage, configurable scheduling, and daily email digests.

> **Documentation:** [Installation Guide](docs/INSTALLATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Migration Guide (v2 → carauto)](docs/MIGRATION_GUIDE.md) · [How It Works](docs/HOW_IT_WORKS.md) · [Roadmap](docs/IMPLEMENTATION_ROADMAP.md)

---

## Which File Should I Download?

Download the binary for your computer from the [**Releases page**](https://github.com/sanjiivsingh/naukri-career-automation/releases):

| Your Computer | File to Download | How to Check |
| :--- | :--- | :--- |
| **Windows (64-bit PC)** | `carauto-windows-x64.exe` | Standard Windows 10 / 11 (x64) |
| **macOS — Apple Silicon (M1 / M2 / M3 / M4)** | `carauto-macos-arm64` | Apple menu → *About This Mac* → Chip shows **Apple M1/M2/M3/M4** |
| **macOS — Intel** | `carauto-macos-x64` | Apple menu → *About This Mac* → Processor shows **Intel** |
| **Linux / Developers** | Source install (see below) | Uses Node.js 22+ |

---

## Step-by-Step Installation & Setup

### Step 1: Install `carauto`

#### Option A: Standalone Executable (No Node.js Required)
1. Download the right file from the [**Releases page**](https://github.com/sanjiivsingh/naukri-career-automation/releases) (and optionally verify it against `checksums.txt`).
2. **On macOS**:
   ```bash
   chmod +x ~/Downloads/carauto-macos-arm64   # or carauto-macos-x64 for Intel
   sudo mv ~/Downloads/carauto-macos-arm64 /usr/local/bin/carauto
   ```
   *(If macOS Gatekeeper warns on first launch, run `xattr -d com.apple.quarantine /usr/local/bin/carauto` or allow it in System Settings → Privacy & Security.)*
3. **On Windows**:
   - Move `carauto-windows-x64.exe` to a permanent folder (for example, `C:\Tools\carauto\carauto.exe`) and add that folder to your **Windows PATH** so `carauto` works from any Command Prompt or PowerShell window.

#### Option B: Install from Source (Developers)
Requirements: **Node.js 22+**, **npm**, and **Git**.
```bash
git clone https://github.com/sanjiivsingh/naukri-career-automation.git
cd naukri-career-automation
npm install
npm run build
npm link
```
Verify from any folder (outside the repo):
```bash
carauto --version
```

---

### Step 2: Run Interactive Setup (and Add Your Resume)
Run:
```bash
carauto setup
```
Keep your resume PDF in **`Downloads`**, **`Desktop`**, or **`Documents`** — during `carauto setup`, it **automatically scans those folders** and lets you press `1` (or `Enter`) to import it (or drag & drop the PDF into Terminal).

You can also add a resume anytime from Terminal:
```bash
carauto resumes add ~/Downloads/your_resume.pdf
```
Your resume is stored in:
- **macOS**: `~/Library/Application Support/carauto/resume/` *(inside your Home folder `~`, NOT `/Library/...`)*
- **Windows**: `%APPDATA%\carauto\resume\`
- **Linux**: `~/.local/share/carauto/resume/`

- **Safe multi-PDF handling**: `carauto` **never deletes** extra PDFs. If you have more than one PDF, `carauto run semi` or `carauto resumes select` lets you choose which one to use.
- **Automatic naming**: Your selected PDF is automatically standardized to `firstname_lastname_role_date.pdf` using the name and role parsed from your resume.

---

### Step 3: What `carauto setup` Configures
The wizard guides you step by step:
1. **Credentials (Masked & Encrypted)**: Prompts for your Naukri email/username and password (masked with `*` while typing) and stores them in **macOS Keychain**, **Windows DPAPI**, or a local AES-256 encrypted store—never in plaintext config files.
2. **Daily Email Digest (Optional)**: Explains Resend and gives you the link **`https://resend.com/api-keys`** to paste your API key (masked with `*`), or press `Enter` to skip.
3. **Resume & Job Preferences**: Shows `[default]` values (press `Enter` to keep), validates inputs, and configures target roles, preferred locations, experience, notice period (`0` = immediate joiner), and minimum ATS match score (default `30`, recommended `> 25`).
4. **Full-Automation Authorization**: Explicitly asks if you authorize unattended submissions.
5. **Browser Provisioning**: Checks for Playwright Chromium and installs it automatically if missing.
6. **Flexible Schedule**: Choose from:
   - `[1]` Manual execution only
   - `[2]` Once daily (custom `HH:MM`)
   - `[3]` Twice daily (custom times)
   - `[4]` On computer startup/login
   - `[5]` Startup/login + daily execution *(recommended — runs one catch-up if your PC was off at the scheduled time)*
   - `[6]` Custom schedule (times, days of week, timezone)

---

### Step 4: (Optional) One-Time LinkedIn Sign-In
If you also want LinkedIn resume sync and past-week Easy Apply:
```bash
npm run linkedin:login   # (when running from source)
```
Sign in (including 2FA) and **close that browser window** when finished. Your session is saved locally and reused automatically.

---

### Step 5: Verify & Run
Run the built-in diagnostics from any terminal:
```bash
carauto doctor
carauto verify
```
Then run in your preferred mode:
- **Semi-Automation** (recommended first):
  ```bash
  carauto run semi
  ```
- **Full-Automation**:
  ```bash
  carauto run full
  ```

---

## Features Explained

1. **Two Execution Modes Sharing One Engine**:
   - **Semi-Automation (`carauto run semi`)**: Lets you pick a resume, review/override target roles & locations, and pauses only when a screening question has no verified answer—letting you answer once or save it for future applications.
   - **Full-Automation (`carauto run full` / scheduled)**: Runs unattended using your confirmed profile, skips & records unknown questions, and emails you a summary with steps to add missing details.
2. **Candidate Profile Provenance**:
   - Every field is tagged `CONFIRMED`, `EXTRACTED`, `INFERRED`, or `UNKNOWN`. Confirmed values are never overwritten, and sensitive declarations (CTC, notice period, offer status, relocation) are never fabricated.
3. **5-Factor Explainable ATS Scoring**:
   - Scores every job `0–100` across **Skills (40%)**, **Role Relevance (25%)**, **Experience Fit (15%)**, **Location Fit (10%)**, and **Freshness (10%)**.
   - Reports **Matched Skills** and **How to Improve Score** side-by-side in your daily digest.
4. **Reliable Submission & Anti-Bot Safety**:
   - Requires visible UI confirmation (never counts HTTP 200 alone as confirmed; marks uncertain submissions as `verification_pending` and never blindly retries).
   - Grants browser geolocation permission at the context level without hardcoded GPS coordinates.
   - Stops immediately on CAPTCHA or security challenges.
   - Prevents concurrent runs via `carauto.lock` and uses atomic file writes.
5. **Market Trends & Resume Insights**:
   - Scans discovered listings daily to highlight top in-demand skills, missing resume keywords, and tailored resume recommendations.
6. **Intelligent Screening Questionnaire Engine (`v3.1.0+`)**:
   - **4-Tier Resolution**: Resolves recruiter questions across **Remembered Answers** (exact + fuzzy match) → **Confirmed Profile** → **Resume & Portal Extraction** → **Smart Screening Defaults** (WFO/Onsite, Rotational Shifts, Relocation, Work Authorization, Background Check).
   - **Universal Form Controls**: Handles text/number inputs, radio ranges (e.g. `5` → `3-6 years`, `0` → `Available now`), `<select>` dropdowns, and consent checkboxes on both **Naukri** and **LinkedIn**.
   - **Semi-Auto Learning & Full-Auto Self-Healing**: Semi mode pauses on unknown questions and saves your answer for future runs; Full mode records unknown questions so you can resolve them anytime with `carauto profile answer`.
   - **Customizable Defaults**: Run `carauto profile defaults` anytime to override any screening default.
7. **Self-Update & Daily Auto-Update (`carauto update`)**:
   - Checks the latest GitHub Release (with live download animation and release notes), verifies SHA-256 checksums, swaps the binary safely on both Windows and macOS, and checks automatically once per day before scheduled runs while preserving all user data.

---

## CLI Commands Reference

### Core Commands
| Command | Description |
| :--- | :--- |
| `carauto setup` | Interactive setup (credentials, resume, preferences, browser, schedule) |
| `carauto run [semi\|full]` | Run in Semi or Full mode (prompts if mode omitted) |
| `carauto sched [status\|set\|enable\|disable]` | View, configure, enable, or disable OS schedule |
| `carauto status` | Show active/paused state, schedule, resume, and application counts |
| `carauto stop` | Pause automation and disable scheduled runs |
| `carauto help` | Show CLI help |

### Useful Commands
| Command | Description |
| :--- | :--- |
| `carauto profile [show\|edit\|defaults\|answer\|audit]` | View/edit profile, customize screening defaults, or answer skipped questions |
| `carauto resumes [list\|select\|add\|validate\|status\|refresh]` | Manage, import, and standardize resume PDFs |
| `carauto jobs` | Search and rank matching jobs (dry-run) |
| `carauto apps` | List tracked job applications |
| `carauto report` | Send daily digest report email |
| `carauto doctor` | Diagnose Node.js, browser, paths, credentials, and scheduler |
| `carauto verify` | Verify configuration, resume, and Chromium readiness |
| `carauto update` | Check/install latest GitHub Release binary with checksum verification |
| `carauto now` | Trigger an immediate Full-Automation run |
| `carauto about` | Show product and creator attribution |
| `carauto --version` | Show installed version |

---

## How to Upgrade to the Latest Version

Upgrading **never overwrites** your saved Keychain/Credential Manager secrets, Resend API key, resume PDFs, profile, application history, or OS schedule.

### Option 1: Built-in Self-Updater (Recommended)
```bash
carauto update
```
This checks the latest GitHub Release, verifies its SHA-256 checksum against `checksums.txt`, and replaces the executable safely.

### Option 2: Manual Upgrade
- **macOS (Apple Silicon / Intel):** Download the latest `carauto-macos-arm64` or `carauto-macos-x64` from [GitHub Releases](https://github.com/sanjiivsingh/naukri-career-automation/releases/latest), then run in Terminal:
  ```bash
  xattr -d com.apple.quarantine ~/Downloads/carauto-macos-*
  chmod +x ~/Downloads/carauto-macos-*
  sudo mv ~/Downloads/carauto-macos-* /usr/local/bin/carauto
  carauto --version
  ```
- **Windows (64-bit):** Download the latest `carauto-windows-x64.exe` from [GitHub Releases](https://github.com/sanjiivsingh/naukri-career-automation/releases/latest) and replace your existing `carauto.exe`.
- **Source Installers:**
  ```bash
  git pull && npm install && npm run build
  ```

After upgrading, run `carauto verify` to confirm everything is ready.

---

## License

Free and open source under the [MIT License](LICENSE) &copy; 2026 Sanjeev Singh. No subscriptions, paywalls, or activation keys.
