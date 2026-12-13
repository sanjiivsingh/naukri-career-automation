# carauto Installation Guide

> **carauto — Career Automation** · Created by **Sanjeev Singh**

---

## Option 1: Standalone Executable (No Node.js Required)

1. Download the binary for your OS from the [GitHub Releases](https://github.com/sanjiivsingh/naukri-career-automation/releases) page:
   - **Windows (x64)**: `carauto-windows-x64.exe`
   - **macOS (Apple Silicon)**: `carauto-macos-arm64`
   - **macOS (Intel x64)**: `carauto-macos-x64`
2. *(macOS/Linux)* Make the binary executable:
   ```bash
   chmod +x carauto-macos-arm64
   sudo mv carauto-macos-arm64 /usr/local/bin/carauto
   ```
3. Run the interactive setup wizard:
   ```bash
   carauto setup
   ```
   carauto will guide you through your profile, resume selection, credentials (stored in your OS keychain), browser provisioning, and optional scheduling.

---

## Option 2: From Source (Developers)

Requirements: **Node.js 22+** and **npm**.

```bash
git clone https://github.com/sanjiivsingh/naukri-career-automation.git
cd naukri-career-automation
npm install
npm run build
npm link   # exposes `carauto` globally
carauto setup
```

---

## Verify Installation

```bash
carauto doctor
carauto verify
```
