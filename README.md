<div align="center">

<img src="https://raw.githubusercontent.com/rishabhnjadhav/DevProof/main/app/icon.svg" alt="DevProof logo" width="72" /> 

# DevProof

### Turn raw logs into bug reports worth reading.

Paste a stack trace. Find the signal. Redact secrets. Ship a report that gives the next person somewhere useful to start.

<a href="https://devproof.rishabhnjadhav1901.workers.dev/" target="_blank" rel="noopener noreferrer"><strong>Open DevProof ↗</strong></a>

<br />

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![React](https://img.shields.io/badge/React-19-149eca?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-4-06b6d4?logo=tailwindcss)

**No account · No telemetry · No automatic uploads**

</div>

---

## The handoff shouldn’t be harder than the bug

Logs are full of useful clues—and noise. DevProof turns terminal output, stack traces, and application errors into a structured report you can review, edit, and export.

Analysis and redaction happen in your browser. Your logs stay there unless you explicitly choose to publish a sanitized report.



## What it does

- **Reads the signal:** Finds errors, exception types, stack frames, file references, timestamps, warnings, and repeated errors.
- **Keeps context:** Preserves the original logs and links findings to their source section and line.
- **Surfaces likely secrets:** Scans for passwords, API keys, bearer tokens, private keys, connection strings, cloud credentials, and optional email addresses.
- **Puts you in control:** Review detections, restore false positives, add custom patterns, and choose which redacted logs belong in a report.
- **Builds a clear handoff:** Edit the title, summary, reproduction steps, expected and actual behavior, environment, and supporting logs.
- **Exports wherever you work:** Download Markdown, structured JSON, or a standalone HTML report.
- **Shares only when you choose:** Publishing sends a sanitized copy for another server-side scan. Shared reports are unlisted, have a default 30-day retention, and come with a deletion key.

## Privacy, by default

DevProof processes logs and report drafts locally in your browser. It does not automatically upload your files or publish anything.

Publishing is optional. If you choose to publish, DevProof sends the sanitized report and only the log sections you selected. The server scans the submitted fields again before storing the report.

Secret detection is best-effort: it can miss unusual formats or flag ordinary text. **Always review the redactions before exporting or publishing.**

## Run it locally

### Requirements

- Node.js 20+
- npm

### Start the development server

```bash
git clone https://github.com/rishabhnjadhav/DevProof.git
cd DevProof
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Useful commands

```bash
npm run build       # Build for production
npm run start       # Run the production build
npm run typecheck   # Check TypeScript
npm test            # Run the test suite
npm run test:watch  # Run tests in watch mode
npm run test:rust   # Run the Rust core tests
npm run build:rust  # Build the Rust core in release mode
```

The Rust core lives in [`rust/`](rust/README.md). The migration is incremental:
the TypeScript implementation stays authoritative until each module's Rust port
passes the recorded behavioural contracts.

## Optional report sharing

Sharing is enabled by default. Configure it with these environment variables:

| Variable | Default | Purpose |
|---|---:|---|
| `DEVPROOF_SHARE_ENABLED` | `true` | Set to `false` to disable publishing |
| `DEVPROOF_DATA_DIR` | `.data` | Directory for the SQLite database |
| `DEVPROOF_REPORT_TTL_DAYS` | `30` | Retention for shared reports, from 1 to 365 days |
| `DEVPROOF_MAX_REPORTS` | `2000` | Maximum number of stored reports |
| `DEVPROOF_BASE_URL` | Request origin | Base URL used to create share links |

When sharing is disabled, local analysis and file exports remain available.

## Built with

- Next.js 16 and React 19
- TypeScript
- Rust core library (`rust/`, migrated incrementally)
- napi-rs for the Node adapter
- Tailwind CSS 4
- Zod
- SQLite via `better-sqlite3`
- Vitest and `cargo test`

---

<div align="center">

**Less log archaeology. Better bug reports.**

</div>
