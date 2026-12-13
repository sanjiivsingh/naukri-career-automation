# carauto Installation Guide

> **carauto — your career. on autopilot.** · Created by **Sanjeev Singh**

---

## 1. Choose Your Download

Go to the [**GitHub Releases**](https://github.com/sanjiivsingh/naukri-career-automation/releases) page and download the file matching your computer:

| Operating System | Architecture | File to Download |
| :--- | :--- | :--- |
| **Windows** | 64-bit (x64) | `carauto-windows-x64.exe` |
| **macOS** | Apple Silicon (M1 / M2 / M3 / M4) | `carauto-macos-arm64` |
| **macOS** | Intel (x64) | `carauto-macos-x64` |
| **Linux / Source** | Any | Clone repository (Node.js 22+ required) |

---

## 2. Install on macOS (Apple Silicon or Intel)

1. Download `carauto-macos-arm64` (M-series Mac) or `carauto-macos-x64` (Intel Mac).
2. Open **Terminal** and run:
   ```bash
   chmod +x ~/Downloads/carauto-macos-*
   sudo mv ~/Downloads/carauto-macos-* /usr/local/bin/carauto
   ```
3. If macOS Gatekeeper blocks the first run:
   ```bash
   xattr -d com.apple.quarantine /usr/local/bin/carauto
   ```
4. Verify from any folder:
   ```bash
   carauto --version
   ```

---

## 3. Install on Windows (64-bit)

1. Download `carauto-windows-x64.exe`.
2. Create a folder such as `C:\Tools\carauto\` and move the file there as `carauto.exe`.
3. Add `C:\Tools\carauto` to your **User PATH**:
   - Press `Win + S`, search **Environment Variables**, open **Edit environment variables for your account**, edit **Path**, and add `C:\Tools\carauto`.
4. Open a new **PowerShell** or **Command Prompt** and verify:
   ```powershell
   carauto --version
   ```

---

## 4. Install from Source (Developers / Linux)

Requirements: **Node.js 22+**, **npm**, and **Git**.

```bash
git clone https://github.com/sanjiivsingh/naukri-career-automation.git
cd naukri-career-automation
npm install
npm run build
npm link
```

---

## 5. First-Time Setup & Verification

1. Keep your resume PDF in **`Downloads`**, **`Desktop`**, or **`Documents`** — `carauto setup` automatically scans those folders and lets you pick it by number (or drag & drop the PDF). You can also run:
   ```bash
   carauto resumes add ~/Downloads/your_resume.pdf
   ```
   *(The managed resume folder is `~/Library/Application Support/carauto/resume/` on macOS, `%APPDATA%\carauto\resume\` on Windows, and `~/.local/share/carauto/resume/` on Linux.)*
2. Run the setup wizard:
   ```bash
   carauto setup
   ```
3. Verify everything is ready:
   ```bash
   carauto doctor
   carauto verify
   ```
4. Start your first run:
   ```bash
   carauto run semi
   ```

---

## 6. How to Upgrade to the Latest Version

Upgrading preserves all user data (credentials, Resend API key, resume PDFs, profile, application history, and schedules).

- **Automatic (`carauto update`):**
  ```bash
  carauto update
  ```
- **Manual (macOS):** Download the latest binary from [GitHub Releases](https://github.com/sanjiivsingh/naukri-career-automation/releases/latest) and overwrite `/usr/local/bin/carauto`:
  ```bash
  xattr -d com.apple.quarantine ~/Downloads/carauto-macos-*
  chmod +x ~/Downloads/carauto-macos-*
  sudo mv ~/Downloads/carauto-macos-* /usr/local/bin/carauto
  carauto --version
  ```
- **Manual (Windows):** Download the latest `carauto-windows-x64.exe` and replace `C:\Tools\carauto\carauto.exe`.
- **From Source:** `git pull && npm install && npm run build`.
