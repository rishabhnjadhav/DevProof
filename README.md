# DevProof

Turn raw logs into redacted, structured bug reports — all in your browser.

DevProof is a local-first, account-free workspace for analyzing terminal logs, stack traces, and application errors. Paste or upload logs, review detected secrets, build a structured report, and export Markdown, JSON, or standalone HTML. Publishing to a shareable URL is always explicit and optional.

## Features

- **Local-first** — Logs, analysis, redaction decisions, and drafts stay in your browser. Nothing is uploaded unless you explicitly publish.
- **Log intake** — Paste text, upload `.log`/`.txt` files (and many other text-based extensions), drag-and-drop, multiple editable sections, size limits, never executes files.
- **Structured analysis** — Detects errors, exception types, stack frames, file paths/line numbers, timestamps, warnings, repeated errors, and related log entries. Original logs are always preserved.
- **Secret redaction** — Detects API keys, bearer tokens, passwords, private keys, connection strings, cloud credentials, and optional emails. Review every detection, restore false positives, add custom patterns. Sanitized preview with redaction count.
- **Report builder** — Title, summary, category, error message, stack trace, reproduction steps, expected/actual behavior, environment details, logs, redaction summary, notes. Missing fields are clearly marked, never invented.
- **Exports** — Downloadable Markdown, JSON, and standalone XSS-safe HTML with a strict Content Security Policy.
- **Optional sharing** — Publish a sanitized copy to the server with an unguessable URL and deletion key. Server re-scans every field before storage. No accounts required. 30-day default retention.
- **Settings** — Theme, redaction preferences, custom patterns, file size limits, persisted to localStorage.

## Stack

- Next.js 16 App Router, React 19, TypeScript
- Tailwind CSS v4
- Zod for validation
- better-sqlite3 (SQLite WAL) for optional sharing
- Vitest for testing
- Lucide React for icons

## Getting started

### Prerequisites

Node.js 20+ and npm.

### Install

```bash
cd devproof
npm install
```

### Run locally

```bash
npm run dev
```

Open http://localhost:3000.

### Build

```bash
npm run build
```

### Typecheck

```bash
npm run typecheck
```

### Test

```bash
npm test
```

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `DEVPROOF_SHARE_ENABLED` | `true` | Set to `false` to disable publishing/shared reports. |
| `DEVPROOF_DATA_DIR` | `.data` | Directory for the SQLite database (relative to cwd). |
| `DEVPROOF_REPORT_TTL_DAYS` | `30` | Default retention for shared reports (1–365 days). |
| `DEVPROOF_MAX_REPORTS` | `2000` | Maximum stored shared reports. |
| `DEVPROOF_BASE_URL` | request origin | Public base URL used to construct share links. |

## Project structure

```
devproof/
├── app/
│   ├── layout.tsx                 # Root layout with providers + theme script
│   ├── not-found.tsx              # 404 page
│   ├── error.tsx                  # Error boundary (client component)
│   ├── icon.svg                   # Favicon
│   ├── globals.css                # Tailwind v4 design tokens & components
│   ├── api/
│   │   ├── health/route.ts        # Health check + sharing status
│   │   ├── reports/route.ts       # POST to publish a report
│   │   └── reports/[id]/route.ts  # GET/DELETE a shared report
│   ├── r/[id]/page.tsx            # Shared report viewer (server component)
│   └── (site)/
│       ├── layout.tsx             # Site shell (header + footer)
│       ├── page.tsx               # Landing page
│       ├── workspace/page.tsx     # Log intake + analysis workspace
│       ├── report/page.tsx        # Report editor
│       └── settings/page.tsx      # Preferences
├── components/
│   ├── ui/                        # Base UI kit (button, input, dialog, etc.)
│   ├── landing/                   # Landing page sections
│   ├── workspace/                 # Log sections, upload, analysis workbench
│   ├── report/                    # Report editor, readiness, export, share panels
│   ├── providers.tsx              # ToastProvider + DevProofProvider (context + IndexedDB)
│   ├── site-header.tsx
│   ├── site-footer.tsx
│   ├── theme-toggle.tsx
│   └── logo.tsx
├── lib/
│   ├── types.ts                   # All shared TypeScript types
│   ├── constants.ts               # Limits, labels, defaults
│   ├── utils.ts                   # Helpers (escapeHtml, slugify, downloadTextFile, etc.)
│   ├── analysis.ts                # Log analyzer (errors, frames, timestamps, etc.)
│   ├── secrets.ts                 # Secret scanning (30+ patterns, overlap resolution, ReDoS guard)
│   ├── redact.ts                  # Redaction engine with keep/redact decisions
│   ├── report.ts                  # Report draft creation, readiness, category inference
│   ├── export.ts                  # Markdown/JSON/HTML export + field sanitization
│   ├── validation.ts              # Zod schemas + settings normalization
│   ├── files.ts                   # File upload validation + reading
│   ├── sample-log.ts              # Sample log data for demos
│   ├── server/
│   │   ├── db.ts                  # SQLite storage (WAL, TTL, delete tokens)
│   │   ├── share.ts               # Server-side re-sanitization pass
│   │   ├── http.ts                # API response helpers
│   │   └── rate-limit.ts          # In-memory IP-based rate limits
│   └── storage/
│       ├── idb.ts                 # IndexedDB + localStorage fallback
│       ├── preferences.ts         # Settings + shares persistence
│       └── draft.ts               # Draft state persistence
└── vitest.config.ts               # Test configuration
```

## Privacy model

- **No telemetry.** No analytics, no tracking, no phone-home.
- **No auto-upload.** Logs never leave your browser unless you explicitly click "Publish."
- **No auto-share.** Shared reports require an explicit publish action.
- **Client-side processing.** Analysis and redaction run entirely in the browser.
- **Server re-scan.** Anything you publish is independently re-scanned server-side before storage. The server never stores unredacted secrets it can identify.
- **Deletion keys.** Each published report gets a deletion key. Keep it if you want to remove the report early. Without it, the report expires automatically (30 days default).

Secret detection is pattern-based and best-effort — it can miss unusual formats and flag false positives. Always review a report before exporting or sharing.

## Sharing behavior

Publishing is opt-in only:

1. From the report editor, review your redactions and report fields.
2. Click "Publish sanitized report." The client sends the sanitized report and selected log sections to `POST /api/reports`.
3. The server validates the payload, re-scans every field with all built-in detectors plus your custom patterns, and stores only the sanitized copy in SQLite.
4. You receive an unguessable share URL (`/r/<16-byte base64url id>`) and a deletion key (32 bytes base64url).
5. The shared page is unlisted, not indexed (`noindex, nofollow`), and expires automatically.
6. Use the deletion key to remove the report early via `DELETE /api/reports/[id]`.

If `DEVPROOF_SHARE_ENABLED=false`, sharing returns 503 and no URL is ever fabricated. Local exports continue to work.

## Rate limits (in-memory, per IP)

- Create: 10 requests/hour
- Read: 240 requests/minute
- Delete: 30 requests/hour

## Limits

| Setting | Default | Range |
|---|---|---|
| Max file size | 2 MB | 0.25–5 MB |
| Max total size | 8 MB | 1–12 MB |
| Max sections | 10 | 1–20 |
| Max custom patterns | 20 | — |
| Max pattern length | 300 chars | — |
| Report title | — | 200 chars |
| Report text fields | — | 12,000 chars |
| Stack trace | — | 50,000 chars |

## Out of scope

- AI chatbot or assistant
- Monitoring, session recording, or alerts
- Teams, organizations, or GitHub issues integration
- Payments or subscriptions
- Desktop, Electron, Flutter, native, or CLI companions

## License

MIT — see the repository for details.