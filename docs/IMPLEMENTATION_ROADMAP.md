# carauto Implementation Roadmap

## Phases

1. **Phase 1 — Repository Audit & Baseline**: Inspect v2.0 codebase, run baseline tests, document architecture, migration, and installation guides.
2. **Phase 2 — Storage, Locking & Credential Security**: Implement OS-standard `carauto/` directories, atomic JSON writes, cross-process lockfile, and macOS Keychain / Windows Credential Manager integration.
3. **Phase 3 — Safe Resume Pipeline**: Preserve `firstname_lastname_role_date.pdf` naming, remove destructive deletion of unselected PDFs, add collision-safe rename + recovery, and expand unit tests.
4. **Phase 4 — Candidate Profile & Provenance Engine**: Structured `CandidateProfile` with `CONFIRMED | EXTRACTED | INFERRED | UNKNOWN` provenance and safe answer resolution.
5. **Phase 5 — Shared Matching & Application Engine**: Explainable 5-factor scoring (`Skills`, `Role`, `Experience`, `Location`, `Freshness`), strict confirmation verification, and application journal.
6. **Phase 6 — Semi-Automation Mode (`carauto run --mode semi`)**: Interactive resume selection, profile review, and pause-and-ask question resolution with scoped memory.
7. **Phase 7 — Full-Automation Mode (`carauto run --mode full`)**: Unattended execution with saved profile, skip-and-report for unknowns, and scheduler integration.
8. **Phase 8 — `carauto` CLI & Visual Experience**: Complete command tree (`setup`, `run`, `profile`, `resume`, `jobs`, `applications`, `status`, `pause`, `resume`, `stop`, `doctor`, `verify`, `update`, `--about`, `--version`, `--help`).
9. **Phase 9 — v2.0 Data Migration**: Automatic non-destructive migration from `~/.local/state/naukri-career-automation` and `.env` into `carauto/` with backups.
10. **Phase 10–12 — Standalone Binaries & CI/CD**: Bundle runtime + Playwright browser provisioning (`carauto doctor`), build `carauto-windows-x64.exe` and `carauto-macos-arm64` / `x64`, and publish GitHub Releases with SHA-256 checksums.
11. **Phase 13–14 — Self-Update & Final Verification**: `carauto update` with checksum verification and rollback, full test suite, and release checklist.
