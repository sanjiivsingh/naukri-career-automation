# Migration Guide: v2.0 (`naukri-career-automation`) → CARAuto

## What Changes for Existing v2.0 Users

1. **CLI Command**: The primary command is now `carauto` (existing `npm start`, `npm run setup`, `npm run status`, `npm run verify`, `npm run stop` aliases remain supported).
2. **Data Directory**:
   - **v2.0**: `~/.local/state/naukri-career-automation/` (macOS/Linux) or `%LOCALAPPDATA%\naukri-career-automation\` (Windows)
   - **CARAuto**: `~/Library/Application Support/CARAuto/` (macOS), `%APPDATA%\CARAuto\` (Windows), `~/.local/share/CARAuto/` (Linux)
3. **Automatic Non-Destructive Migration**:
   - On first run (or via `carauto setup`), CARAuto checks for v2.0 state (`applied-jobs.json`, `market-trends.json`, `linkedin-profile/`, daily markers) and `.env`.
   - It creates a backup in `CARAuto/backups/` and copies your history, LinkedIn session, and preferences into `CARAuto/` without deleting your v2.0 files.
   - Passwords and API keys in `.env` are migrated into your OS credential store (macOS Keychain / Windows Credential Manager) when supported.
4. **Resume Safety**:
   - CARAuto preserves `firstname_lastname_role_date.pdf` renaming, but **no longer deletes** extra PDFs in `resume/`. If multiple PDFs are present, Semi mode asks you to pick one and Full mode stops with a clear message.
