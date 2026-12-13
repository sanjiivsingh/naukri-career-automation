# carauto — System Architecture

> **carauto — Career Automation**
> Created by **Sanjeev Singh** · [GitHub](https://github.com/sanjiivsingh) · [Repository](https://github.com/sanjiivsingh/naukri-career-automation)

---

## 1. Design Principles

1. **Shared Execution Engine**: Semi-Automation and Full-Automation differ only in how they collect inputs and resolve unknown screening questions—never in how they discover, score, submit, verify, or record applications.
2. **Provenance-First Candidate Profile**: Every profile field carries its source (`CONFIRMED`, `EXTRACTED`, `INFERRED`, or `UNKNOWN`) and timestamp. Confirmed user data is never overwritten by weak inference, and consequential declarations (CTC, notice period, offer status, relocation) are never fabricated.
3. **Reliability & Idempotency**: Atomic file writes (`temp -> rename`), cross-process single-instance locking, strict confirmation verification (never relying on HTTP 200 alone), and immediate halt on CAPTCHA or security challenges.
4. **Local-First & Zero-Runtime End-User Experience**: All data lives under OS-standard application directories (`~/Library/Application Support/carauto/` on macOS, `%APPDATA%/carauto/` on Windows), credentials use OS keychains where available, and standalone binaries bundle the runtime.

---

## 2. Module Layout (`src/`)

```text
src/
├── cli/               # carauto CLI entrypoint, commands, prompts, formatters
├── modes/
│   ├── semi/          # Mode A: Interactive setup, run-time review, question prompt
│   └── full/          # Mode B: Unattended profile-driven run & scheduler integration
├── profile/           # CandidateProfile schema, provenance resolver, answer engine
├── resume/            # Safe single-PDF selection, parsing, validation, renaming
├── discovery/         # Shared normalized JobListing & deduplication
├── matching/          # Explainable 5-factor scoring (Skills, Role, Exp, Loc, Freshness)
├── application/       # Lifecycle state machine, screening engine, confirmation verifier
├── platforms/
│   ├── naukri/        # Naukri login, resume upload, search, apply & chatbot handler
│   └── linkedin/      # LinkedIn persistent session, resume sync, Easy Apply
├── reporting/         # Market trends, application summaries, Resend/SMTP digests
├── storage/           # OS paths, atomic writes, process lock, v2.0 data migration
├── security/          # macOS Keychain & Windows DPAPI/Credential Manager wrapper
└── runtime/           # Browser provisioning, repair, diagnostics, self-update
```

---

## 3. Application Lifecycle State Machine

```text
DISCOVERED ──► EVALUATED ──► ELIGIBLE ──► PREPARED ──► SUBMITTED ──► CONFIRMED
                   │            │            │             │
                   ▼            ▼            ▼             ▼
             SKIPPED_LOW_MATCH  │      SKIPPED_UNKNOWN   VERIFICATION_PENDING
                          SKIPPED_DUPLICATE /            FAILED
                          SKIPPED_EXTERNAL_REDIRECT /
                          BLOCKED_SECURITY
```

---

## 4. Storage Layout

| OS | Base Directory |
| :--- | :--- |
| **macOS** | `~/Library/Application Support/carauto/` |
| **Windows** | `%APPDATA%\carauto\` |
| **Linux** | `~/.local/share/carauto/` |

Subdirectories: `config/`, `profile/`, `resume/`, `state/`, `browser/`, `logs/`, `reports/`, `cache/`, `backups/`.
