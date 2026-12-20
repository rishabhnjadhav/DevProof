# DevProof Rust migration

Status: Phase 6 complete (final planned phase).
Branch: `rust-rewrite` (never `main`).

## 1. Repository audit

| Area | State |
| --- | --- |
| Framework | Next.js 16.4.6 (App Router), React 19.3.1, TypeScript 5.9 |
| Styling | Tailwind CSS 4, custom DevProof tokens in `app/globals.css` |
| Validation | Zod 4 |
| Persistence | SQLite via `better-sqlite3` (`.data/devproof.sqlite`), IndexedDB/localStorage in the browser |
| Tests | Vitest 5, 5 files, 29 tests |
| Size | ~11.6k lines across `app/`, `components/`, `lib/`; core logic ~3.4k lines in `lib/` |

HTTP surface:

- `POST /api/reports` - validate, sanitize and persist a shared report.
- `GET|DELETE /api/reports/[id]` - read or delete a shared report.
- `GET /api/health` - database and sharing status.
- `GET /r/[id]` - server-rendered shared report page.

Core modules that are migration candidates:

| Module | Lines | Responsibility |
| --- | ---: | --- |
| `lib/analysis.ts` | 671 | Line classification, stack frames, timestamps, file references, repeated errors, related context |
| `lib/secrets.ts` | 592 | 30 secret detectors, preferences, custom-pattern validation, overlap resolution |
| `lib/export.ts` | 595 | Report-field re-scan, Markdown/JSON/HTML renderers |
| `lib/report.ts` | 463 | Category inference, title/summary suggestions, readiness checks |
| `lib/redact.ts` | 127 | Decision-aware text and section redaction |
| `lib/validation.ts` | 207 | Share/draft/settings schemas |
| `lib/server/*` | 466 | SQLite, HTTP helpers, rate limiting, server-side re-sanitization |

### Baseline (measured before any change)

```
node --version      v26.15.0
npm --version       12.2.3 (via corepack; npm is not on PATH)
rustc --version     1.100.1
cargo --version     1.100.1

npm ci              85 packages installed, 0 vulnerabilities
npm test            29 passed (5 files)
npm run typecheck   clean
npm run build       success (pre-existing Turbopack warning about path.resolve in lib/server/db.ts)
```

The build warning is pre-existing and unrelated to this migration. It is recorded here
rather than suppressed.

## 2. Security and privacy audit

DevProof is local-first by design: analysis and redaction run in the browser and nothing
is uploaded unless the user explicitly publishes a report.

Verified strengths:

- Publishing re-scans every report field and every selected log server-side
  (`sanitizeShareRequest`); the server never trusts the client's redaction.
- SQLite access uses prepared statements; report IDs and delete tokens are generated with
  `crypto.randomBytes`; delete tokens are stored as SHA-256 hashes and compared with
  `timingSafeEqual`.
- Share requests are bounded by Zod limits, a 700 KB body cap and per-IP rate limits.
- The standalone HTML export has a `default-src 'none'` CSP, escapes all interpolated
  content and contains no script.
- No hardcoded credentials, no `eval`, no unsanitized `innerHTML`. The only
  `dangerouslySetInnerHTML` is the static theme bootstrap script in `app/layout.tsx`.
- `npm audit` reports 0 vulnerabilities.

Genuine gaps to address in later phases (not hidden or suppressed):

1. Rate limiting is per-process in memory, and `X-Forwarded-For` is trusted. Behind a
   misconfigured proxy this is spoofable, and limits reset on restart. Fix with a
   deployment-aware key strategy and documentation.
2. Next.js responses have security headers but no Content-Security-Policy (only the HTML
   export does). Add a compatible CSP in the hardening phase.
3. The shared report page accepts `delete_token` in the query string but never uses it,
   and its "Edit this report" link does not hydrate the report into the workspace.
4. `better-sqlite3` install scripts are blocked by this environment's npm policy. The
   production build works, but running the SQLite API locally needs an explicit approval
   step; document it.
5. No `Strict-Transport-Security` header (only meaningful on HTTPS deployments).

None of these justify weakening or removing existing behavior.

## 3. Target architecture

```
rust/
  Cargo.toml                 # workspace
  crates/
    devproof-core/           # pure Rust library, no Node dependency
    devproof-node/           # napi-rs adapter (server/CLI only)
  fixtures/                  # contracts recorded from the TypeScript implementation
```

Principles:

- `devproof-core` is framework-free and testable with plain `cargo test`.
- The TypeScript JSON contracts stay authoritative until the Rust implementation for a
  module is proven by differential fixtures.
- TypeScript modules are deleted only after their Rust port passes the same behavioral
  fixtures and the application is wired to the port.
- SQLite stays on `better-sqlite3` until there is a measured reason to move it. The Node
  API contract must not change.
- The application stays local-first. Rust code runs locally; no new network calls.

### napi-rs evaluation

napi-rs is a good fit for Node-only surfaces: share sanitization, report persistence and
CLI tooling. It cannot run in the browser, where DevProof currently performs analysis and
redaction, so adopting it does not by itself move the client-side hot path. For the
browser the options are `wasm32-unknown-unknown` (wasm-bindgen) or keeping TypeScript.

Decision for Phase 1: prove the napi-rs toolchain with a minimal adapter crate and keep
the browser path unchanged. Revisit WASM only after benchmarks show the Rust analysis
core is worth shipping to the client.

Result: the adapter built and replayed every recorded contract in Node 26
(`scripts/check-napi.mjs`). Build and load commands are documented in `rust/README.md`.
No native artifact is committed.

### Regex compatibility risk

The existing detectors use JavaScript regex features, including lookbehind. Rust's
`regex` crate does not support lookaround. The parity options are the `regress` crate
(ECMAScript-compatible engine) or `fancy-regex`. This must be settled with a differential
corpus before porting `lib/secrets.ts`.

Resolved for analysis in Phase 3: a hybrid backend uses Rust `regex` after an explicit
ECMAScript-semantics translation, and keeps `regress` for patterns that need
backreferences or UTF-16-counted bounded repetition. See section 11.

## 4. Migration phases

| Phase | Scope | Gate |
| --- | --- | --- |
| 1 | Rust workspace, shared types + serialization | Rust contract tests replay TS-recorded fixtures |
| 2 | Log parsing and analysis | Differential output on sample + generated corpus; benchmark |
| 3 | Exception and stack-trace detection | Frame-level parity |
| 4 | Timestamp and file-reference extraction | Parity across formats |
| 5 | Repeated-error grouping | Key and ordering parity |
| 6 | Secret scanning and custom patterns | Every detector's matches compared with TS |
| 7 | Redaction, report generation, server share path | Redacted output byte parity |
| 8 | Frontend review and improvement | No workflow regression; a11y improvements |
| 9 | Security hardening and final validation | All suites, typecheck, lint if added, production build |

Prioritization is measurement-driven. Parsing/scanning large logs is the first candidate
because it is CPU-bound and operates on every line. UI formatting and storage helpers
stay in TypeScript unless a benchmark proves otherwise.

## 5. Benchmark strategy

- Corpus: the sample logs, a 10x repetition, and a generated 20k-line section.
- Measure TypeScript (Vitest/Node) and Rust release builds with the same inputs.
- Report wall time and peak memory; no performance claim is published before a number
  exists.
- A module only moves if Rust shows a meaningful benefit or removes a real class of bug.

## 6. Frontend plan (Unslop review)

Preserve the identity: neutral zinc surfaces, one blue accent, mono labels, dense
developer-tool feel. Do not replace it with generic AI-generated gradients and card soup.

Observed improvements to make in Phase 8:

- Typography floor: `text-[9px]`/`text-[10px]` is used for meaningful content in many
  places; raise the floor and keep tiny type only for decorative metadata.
- Consolidate the many one-off text sizes, paddings and badge styles into tokens.
- Loading and error states exist but are inconsistent between workspace, report and
  share panels; unify them.
- The shared report page's edit action does not hydrate the report; make the workflow
  honest.
- Keep and extend the existing keyboard/ARIA work (skip link, dialog semantics, live
  regions), and add a focus-visible audit.
- Empty states should stay specific to DevProof, not generic "No data yet" cards.

## 7. Git workflow

- All work on `rust-rewrite`.
- Logical commits: planning, workspace, core types, tests, integration.
- No force-push and no direct commits to `main`.
- A pull request is created only if the user asks for one.

## 8. Phase 1 scope

1. Cargo workspace under `rust/`.
2. `devproof-core` with every shared type from `lib/types.ts`, serde field names matching
   the JSON contracts exactly.
3. JSON helpers and unit tests.
4. TS-recorded contract fixtures and Rust replay tests.
5. Minimal napi-rs adapter proving Node integration.
6. No TypeScript module is deleted or changed in behavior.

## 9. Phase 1 result

Delivered:

- Cargo workspace `rust/` with `devproof-core` and `devproof-node`.
- All shared contracts from `lib/types.ts`: sections, findings, frames, file
  references, timestamps, repeated groups, level counts, analysis result,
  secret matches/scan results, redaction decisions/summaries/results, custom
  patterns, settings, report drafts, shared report payloads, draft state, share
  records and share responses.
- Optional fields are omitted like `undefined`; nullable fields serialize as
  `null`; every enum uses the exact TypeScript string.
- `rust/fixtures/contracts.json` recorded from the real TS implementation and
  replayed by Rust for nine payload families.
- napi-rs adapter loaded from Node and verified against the same fixtures.

Verification:

```
npm test            30 passed (6 files)
npm run typecheck   clean
npm run build       success
cargo test          10 passed
cargo clippy        clean with -D warnings
cargo fmt           applied
```

Unresolved / deliberately deferred:

- The napi adapter is not imported by Next.js yet; there is no server-side use
  case until the share path is ported (Phase 7).
- No benchmarks yet, therefore no performance claims.
- WASM for the browser path is an open decision to revisit after Phase 2
  benchmarks.
- Regex-engine parity for secret detectors is unresolved until Phase 6.

Next phase: port log parsing and analysis (Phase 2) behind differential tests,
then benchmark TypeScript against Rust before wiring anything into the app.

## 10. Phase 2 result

Delivered:

- `devproof-core::analysis`: a complete port of `lib/analysis.ts` (line
  classification, error/warning findings, exception types, stack-frame parsing
  for JS/Python/Java/.NET/Go/Ruby/generic, timestamps, file references,
  repeated groups, related context, all caps and ordering rules).
- `devproof-core::js`: JavaScript string semantics (UTF-16 lengths, hashes,
  truncation, CRLF splitting, position resolution, ICU collation).
- `rust/fixtures/analysis-corpus.json`: 58 differential cases recorded from
  the TypeScript engine, plus a seeded fuzzer.
- `tests/analysis_parity.rs`: full-result replay with first-difference paths.
- Shared benchmark datasets and both benchmark harnesses.

### Differential coverage

Cases include: empty input/section, sample API and worker logs, malformed
lines, Python tracebacks (including chained), Node/Java/.NET/Go/Ruby/generic
stacks, blank gaps inside stacks, frame-after-error, Unicode text, Unicode
whitespace, CRLF/mixed endings, timestamp formats and overlaps, file-reference
edge cases, repeated-message normalization, duplicate section IDs and names,
fatal primary selection, HTTP statuses, level boundaries, cap cases (errors,
timestamps, files, repeated, related), a 20k-line truncation case, a
20k-character stack slice and 10 seeded fuzz cases.

One mismatch was found and fixed: `findExceptionType` used
`contains("panic:")` in Rust instead of the TypeScript `\bpanic:` regex, so a
line such as `statusCode=500panic:` produced an exception type in Rust but not
in TypeScript. The port now uses the exact regex.

A deeper one-off fuzz run (150 cases x 150 lines = 22,500 lines) also matched
after the fix. Its corpus was not committed; the committed corpus uses 10 cases
x 80 lines.

### Benchmark results

Environment: same machine, Node 26.15.0, Rust 1.100.1 release build. Two warm-up
runs, then medians of 30/15/5/10/10 runs for small/medium/large/repeated/stack.
Datasets are shared JSON files generated by `scripts/generate-bench-data.mjs`.

TypeScript (Vitest/Node):

| dataset | median ms | min ms | mean ms | MiB/s | RSS MB |
| --- | ---: | ---: | ---: | ---: | ---: |
| small | 0.37 | 0.23 | 0.45 | 6.3 | 78 |
| medium | 8.06 | 7.39 | 9.02 | 17.1 | 96 |
| large | 47.57 | 44.29 | 47.95 | 19.3 | 132 |
| repeated | 84.27 | 76.77 | 84.65 | 6.3 | 233 |
| stack | 85.09 | 77.56 | 83.76 | 3.7 | 237 |

Rust (`regress` engine, release):

| dataset | median ms | min ms | mean ms | MiB/s | RSS MB |
| --- | ---: | ---: | ---: | ---: | ---: |
| small | 0.75 | 0.72 | 0.77 | 3.1 | 4 |
| medium | 34.08 | 33.19 | 34.04 | 4.0 | 6 |
| large | 193.79 | 190.67 | 193.18 | 4.7 | 9 |
| repeated | 274.73 | 268.64 | 277.57 | 1.9 | 13 |
| stack | 304.83 | 293.52 | 303.47 | 1.0 | 12 |

Conclusion: the Rust port is 2-4x slower than TypeScript on every dataset.
Rust uses far less RSS, but that is not a reason to adopt it. No performance
claim is made in Rust's favour.

A separate microbenchmark on the 20k-line dataset showed the `regex` crate is
15-40x faster than `regress` for individual patterns (for example HTTP
0.66 ms vs 25-38 ms, file references 1.42 ms vs 22-34 ms). That probe is
indicative only: its level pattern had to drop the lookahead, and Rust `regex`
has different Unicode defaults, so it is not parity-verified. It does identify
the concrete next step: a hybrid regex backend with the ECMAScript engine kept
for the few patterns that need lookahead/backreferences.

### Quality checks

```
npm test            32 passed (8 files)
npm run typecheck   clean
npm run build       success
cargo test          31 passed (27 unit, 1 parity, 3 contracts)
cargo clippy        clean with -D warnings
cargo fmt --check   clean
```

### Unresolved

- Performance: not integration-ready. Do not switch production analysis to Rust
  until a backend change is measured to beat the TypeScript engine.
- `localeCompare` is environment-dependent in TypeScript; the Rust port pins
  ICU4X root collation and matches the recorded environment.
- Truncation that would split a surrogate pair is lossy in Rust (U+FFFD)
  because Rust strings cannot hold lone surrogates. No recorded corpus case
  hits this.
- The napi adapter is still not consumed by the app.

Next phase: Phase 3 (exception and stack-trace refinements) can proceed for
correctness, but production integration stays blocked on the performance
finding above.

## 11. Phase 3 result

Goal: remove the 2-4x slowdown measured in Phase 2 without changing behaviour.

### Bottlenecks with evidence

The Phase 2 release profile over the 20k-line dataset showed the ECMAScript
engine dominating: HTTP pattern 38.4 ms, file-reference scan 37.1 ms,
timestamp detection 37.7 ms, exception pattern 30.1 ms, error marker 29.4 ms,
level pattern 25.1 ms, Ruby frame 18.1 ms and `parse_frame` 28.8 ms (these
overlap because the full pipeline calls some of them conditionally).

After the hybrid backend, the same profile showed `parse_frame` 16.5 ms,
timestamp detection 10.0 ms, file scan 8.5 ms, level 3.5 ms and exception
3.1 ms. The next bottleneck was algorithmic, not regex: for every detected
error the port re-parsed each line of its extracted stack to count frames
(300 errors x up to 440 lines on the stack-heavy dataset).

### Optimizations implemented

1. **Hybrid regex backend** (`matcher.rs`): Rust `regex` where ECMAScript
   semantics can be translated exactly, `regress` where they cannot.
2. **Explicit ECMAScript translation**: ASCII `\d`/`\w`/`\b`, the exact
   JavaScript `\s` set (includes U+FEFF, excludes U+0085), JavaScript dot
   (excludes all line terminators), and ASCII-only case folding.
3. **Allocation-free matches**: capture groups live in an inline array instead
   of a `Vec` per match.
4. **Precomputed line scan**: blank/header/continuation facts are computed once
   per section instead of on every stack-window step.
5. **Frame counting from parsed data**: the stack builder counts frames against
   the already-parsed line set while applying the 20k cap; only a line cut by
   the cap is parsed again.
6. **Set instead of map**: frame line numbers use `HashSet<usize>`; parsed
   frames were never read back, only their presence.
7. **`parse_frame` prechecks**: cheap `contains`/prefix checks gate the Python,
   Go, Ruby and generic regexes.
8. **Timestamp early exit**: once a pattern matches at index 0, no later
   pattern can be earlier or win a tie.

### Regex backend classification

| Engine | Patterns | Why |
| --- | --- | --- |
| Rust `regex` | Every analysis, cleanup and normalization pattern except the two below | Translated ECMAScript semantics |
| `regress` | `QUOTED_STRING_RE` | Backreference `\1` |
| `regress` | Bracketed timestamp `\[(\d{4}-... [^\]]{0,40})\]` | Bounded repetition counts UTF-16 units in JavaScript |

`LEVEL_RE` is on `regex` with the trailing boundary consumed instead of a
lookahead; `replace_level` replaces only through the level token so the output
matches TypeScript. `BARE_ERROR_RE`'s lookahead becomes a consuming suffix
because only match existence is used.

### Differential and fuzz results

- The 58-case corpus replays the complete JSON result: pass.
- The deeper one-off fuzz run (150 cases x 150 lines = 22,500 lines) was
  recorded from TypeScript and replayed in Rust: pass. The standard 10-case
  corpus is what is committed.
- The hybrid translation initially failed one case: `LEVEL_RE` consumed the
  trailing separator, shortening a cleaned message in the Go panic case. The
  fix was `replace_level`, not a fixture change.

### Benchmarks

Same machine, Node 26.15.0, Rust 1.100.1 release. Three independent sessions
of each harness; each session uses two warm-ups and medians of
30/15/5/10/10 runs. Values are the median of the three session medians.

| dataset | TS ms | Rust before ms | Rust after ms | after vs before | TS / after | TS MiB/s | Rust MiB/s | TS RSS MB | Rust RSS MB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| small | 0.40 | 0.78 | 0.19 | 4.11x | 2.11x | 5.8 | 12.2 | 78 | 7 |
| medium | 9.40 | 37.84 | 8.66 | 4.37x | 1.09x | 14.6 | 15.9 | 95 | 8 |
| large | 51.29 | 217.80 | 43.79 | 4.97x | 1.17x | 17.9 | 21.0 | 138 | 10 |
| repeated | 88.07 | 327.94 | 33.28 | 9.85x | 2.65x | 6.1 | 16.0 | 244 | 10 |
| stack | 90.96 | 330.22 | 34.57 | 9.55x | 2.63x | 3.5 | 9.2 | 252 | 9 |

The before column was produced by checking out the Phase 2 commit in a
temporary worktree and running the same harness three times. RSS is
process-wide and coarse: Node keeps a much larger runtime/heap footprint, so
the memory comparison is directionally honest but not an isolated allocation
measurement.

### Quality checks

```
npm test            32 passed (8 files)
npm run typecheck   clean
npm run build       success
cargo test          37 passed (33 unit, 1 parity, 3 contracts)
cargo clippy        clean with -D warnings
cargo fmt --check   clean
```

### Remaining limitations

- Rust `regex` dot matches scalar values while JavaScript non-`u` dot matches
  UTF-16 units. Patterns with bounded repetition over dot or a negated class
  stay on `regress`; unbounded patterns are insensitive to the difference.
- Truncation that splits a surrogate pair is still lossy in Rust (U+FFFD).
- `localeCompare` remains environment-dependent in TypeScript; Rust pins
  ICU4X root collation.
- ICU4X collation adds a sizeable dependency. Review binary size before any
  WASM build.
- There is no WASM build yet, and the napi adapter is Node-only. Production
  browser analysis still runs TypeScript.

### Recommendation

Parity is proven and the Rust engine is now faster on all measured datasets,
so the performance blocker is cleared. It is not yet ready to replace the
production implementation: build a WASM target, put the differential corpus in
CI, review the ICU/WASM size cost, and roll it out behind a feature flag with
the TypeScript path as the fallback. Server-side sharing could adopt the napi
adapter earlier because it is already Node-only.

## 12. Phase 4 result

Scope: secret detection, redaction and validation. Reports and exports were
not migrated. The TypeScript modules remain the production implementation.

### Delivered

- `secrets.rs`: all 28 built-in detectors, custom patterns, preference
  toggles, overlap resolution by pattern priority, per-pattern (600) and
  per-section (2,000) caps, masking, placeholder filtering and issue messages.
- `redact.rs`: decision-aware text and section redaction, overlap and bounds
  guards, placeholder summary and sanitized text assembly.
- `validation.rs`: Zod-equivalent share request, report draft, custom pattern,
  settings, file, redaction and identifier validation with exact issue paths,
  messages and ordering; `normalizeSettings` with clamping and fallback.
- `js::PositionResolver` now exposes UTF-16 offsets, so `SecretMatch.start`/
  `end` match JavaScript code-unit indices.
- Three new differential corpora and tests.

### Differential coverage

Secrets corpus (`rust/fixtures/secrets-corpus.json`):

- 18 scans, 5 redaction results, 8 custom-pattern tests, 12 pattern
  validations and 1 direct `redactText` case.
- 27 of the 28 built-in detector IDs produce matches across the corpus.
  `anthropic-key` is unreachable: the earlier `openai-key` pattern matches
  every string it could match and wins overlap resolution. This is existing
  TypeScript behaviour, recorded as `anthropic-shadowed-by-openai`, not a
  regression and not "fixed" here.
- Cases include empty input, whitespace, malformed lines, multiline private
  keys, unterminated keys, Unicode/CRLF content, duplicate section IDs,
  placeholders, disabled preferences, custom patterns (valid, disabled,
  invalid flags), overlapping ranges, out-of-bounds matches and the
  600-match per-pattern cap.

Validation corpus (`rust/fixtures/validation-corpus.json`):

- 64 share-request cases (7 valid, 57 invalid), 15 settings normalization
  cases, 8 custom-pattern cases, 5 report IDs and 5 delete tokens.
- Covers missing/wrong-typed fields, every length bound, enums, literals,
  arrays, records, nested objects, transforms (trim), defaults, unknown-key
  stripping, array-too-big short-circuiting, issue ordering and all three
  cross-field refinements.

All recorded cases pass in Rust.

### Security results

- ReDoS guard rules are ported and tested against nested quantifiers,
  quantified alternations, huge repeats and backreferences; valid lookbehind
  patterns are still accepted.
- `SecretMatch`'s `Debug` implementation never prints the detected value.
  A regression test asserts a scanned secret does not appear in debug output.
- Custom-pattern compile errors never include the sample being tested.
- Overlapping and out-of-bounds redaction ranges are covered by fixtures.
- No built-in detector was weakened; all patterns are the original sources.
- The server re-scan path was not modified.

### Remaining mismatches

- Regex syntax error text: V8 versus `regress`. Validity matches; wording is
  engine-specific and marked `engine-syntax` in the corpora.
- Custom patterns are JavaScript regexes; `regress` targets ES2018 and assumes
  `u` semantics. Edge differences for exotic custom patterns (astral dot
  counting, Unicode case folding) are possible but not observed in the corpus.
- Masking/truncation that would split a surrogate pair yields U+FFFD in Rust.
- `localeCompare` collation remains pinned to ICU4X root in Rust.

### Quality checks

```
npm test            34 passed (10 files)
npm run typecheck   clean
npm run build       success
cargo test          63 passed (49 unit, 1 analysis parity, 3 contracts,
                             5 secrets parity, 5 validation parity)
cargo clippy        clean with -D warnings
cargo fmt --check   clean
```

### Phase 5 readiness

Ready to proceed to the next migration phase. The three modules are
independently testable, fully replayable against TypeScript, and no production
code was switched. Integration still needs a WASM target for browser use and a
feature-flagged rollout with the differential suites in CI.

## 13. Phase 5 result

Scope: reports, exports and server-side data handling. The frontend and public
API routes were not redesigned, and every TypeScript module remains available.

### Delivered

- `report.rs`: category inference, title/summary suggestions, readiness
  checklist, missing-information helpers and draft creation.
- `export.rs`: report-field re-sanitization plus Markdown, structured JSON and
  standalone HTML exports. The HTML keeps its `default-src 'none'` CSP,
  escaping and no-script design.
- `share.rs`: the independent server-side share sanitizer, including control
  and bidi character stripping.
- `store.rs`: SQLite persistence with the identical schema and indexes,
  prepared statements, SHA-256 delete-token hashes, timing-safe comparison,
  TTL expiry, max-report eviction and the 600 KB payload cap.
- napi adapter functions for validation, sanitization and the store.
- Opt-in API integration (`DEVPROOF_RUST_CORE=1`) in the publish, read, delete,
  health and shared-report paths, with TypeScript as the fallback.

### Differential results

| Corpus | Coverage | Result |
| --- | --- | --- |
| Report | 58 analysis cases: category, title, summary (with/without redaction), draft, readiness, environment helpers, edited drafts | pass |
| Export | 14 cases x Markdown/JSON/HTML, including HTML injection, empty report, backtick fences, Unicode/CRLF and null analysis | byte-identical |
| Share | 10 requests: control characters, excluded logs, secret-bearing report fields, Unicode, custom patterns | pass |
| Store | insert/read/views, delete authorization, expiry, eviction, oversized payload, schema/indexes, SHA-256 | pass |

One export mismatch was found and fixed: `byCategory` is an insertion-ordered
JavaScript object and the Markdown renders its order. The contract now uses an
ordered map; no fixture was adjusted.

### Actual API behaviour

`scripts/api-smoke.mjs` runs 25 checks against a real `next start` server:
health, invalid publish, publish, read/views, wrong-token delete, authorized
delete and post-delete 404.

- TypeScript path (flag off): 25/25.
- Rust path (flag on): 25/25, with the server log confirming
  `DevProof Rust core loaded` and zero fallback messages.

An earlier flag-on run silently fell back because Turbopack rewrote a dynamic
`require`. That was caught by checking the server log, not by the passing HTTP
tests. The loader now uses `process.dlopen`, which bundlers leave alone.

### Database compatibility

- `better-sqlite3` created a report, then the Rust store read it and deleted it
  using the hashed token: GET 200, DELETE 200.
- The Rust store created a report, then `better-sqlite3` read it and deleted it:
  GET 200, DELETE 200.
- Both use the same `devproof.sqlite` schema and WAL configuration.

### Security

- The standalone HTML export still escapes every interpolation and keeps the
  restrictive CSP; the injection fixture produces no `<script`.
- The server re-scans report fields and logs before storage. A regression
  assertion confirms a stored payload does not contain the input secrets.
- Delete tokens are hashed and compared in constant time.
- Request-size limits, rate limiting, Zod/native validation and API error
  contracts are unchanged.
- The Rust path is opt-in; the default remains TypeScript.
- No automatic uploads or new network calls were introduced.

### Remaining limitations

- Both SQLite implementations can be loaded in one process. They were verified
  against each other sequentially; concurrent writers rely on SQLite WAL and
  busy timeouts.
- `path.resolve(process.cwd(), ...)` triggers Turbopack's dynamic-filesystem
  warning, the same class as the pre-existing `lib/server/db.ts` warning.
- The napi addon is an environment-specific artifact and is not committed.
- Regex syntax error text and lone-surrogate truncation limits from earlier
  phases still apply.
- Browser analysis remains TypeScript; only server paths use napi-rs.

### Quality checks

```
npm test            37 passed (13 files)
npm run typecheck   clean
npm run build       success
cargo test          86 passed
cargo clippy        clean with -D warnings
cargo fmt --check   clean
```

### Phase 6 readiness

Ready. Report, export, share and store ports are differential-tested, and the
opt-in server path was exercised end to end with the Rust addon confirmed
loaded. The TypeScript implementation remains the production default.

## 14. Phase 6 result

Final planned phase. No further migration phases are planned.

### Browser WASM

- `rust/crates/devproof-wasm` exposes the pure core through `wasm-bindgen`:
  analysis, secret scan, redaction, report draft, all three exports, share
  validation/sanitization, settings normalization and custom-pattern helpers.
- The SQLite store is gated behind the `store` Cargo feature and is excluded
  from the WASM build (`devproof-core --no-default-features`).
- WASM functions never read the clock: callers pass timestamps, which also
  avoids `SystemTime` on `wasm32-unknown-unknown`.
- Bundle size, measured:
  - default release + wasm-bindgen: **4.1 MB** wasm, 19 KB JS glue;
  - `lto=true`, `opt-level="z"`, `codegen-units=1`, `strip=true`: **3.0 MB**.
  - ICU4X collation/normalization data dominates. `wasm-opt` was not
    available in this environment; CI can add it.
- Parity: `scripts/wasm-smoke.mjs` replayed the corpora through the WASM
  module: **212 complete-output comparisons passed** (58 analysis, 18 secret
  scans, 64 share validations, 15 settings, 15 exports x 3 formats, 12 share
  sanitizations).
- Browser integration is deliberately not enabled. The workspace calls
  analysis synchronously inside event handlers and `useMemo`; wiring WASM
  needs async initialization across the client. TypeScript remains the
  browser path, so this is a library build, not a shipped client feature.

### CI

`.github/workflows/ci.yml` adds three jobs: Node (clean `npm ci`, tests,
typecheck, production build, `npm audit`), native Rust (tests, clippy,
fmt, RustSec audit), and WASM (build, wasm-bindgen, corpus replay).

The workflow was authored and every command it runs was executed locally.
The GitHub-hosted runner itself cannot be executed from this environment, so
the workflow's green status on GitHub is not claimed.

### Frontend

Preserved the DevProof identity and made a targeted pass:

- Raised the typography floor: no text below 10px remains (18 TSX files),
  with content labels moving from 8-10px to 10-12px.
- Added `aria-current="page"` to active desktop and mobile navigation.
- Skeletons are now `role="status"` with screen-reader loading text.
- Empty states use a readable base/sm scale.
- The shared report page no longer claims "Edit this report" when it only
  opens the workspace, and the unused `delete_token` query handling was
  removed.
- Focus-visible styling was already present globally and was kept.

Verified by typecheck, production build and server-side rendering of `/`,
`/workspace`, `/report`, `/settings` and `/r/[id]` (all HTTP 200). No visual
regression suite exists.

### Security audit

Fixed:

- Added a production Content-Security-Policy (Next requires inline scripts and
  styles, so `'unsafe-inline'` remains for those two directives).
- Added HSTS, Cross-Origin-Resource-Policy, `X-DNS-Prefetch-Control` and
  `X-Permitted-Cross-Domain-Policies`.
- Removed dead `delete_token` query-string handling from the shared report
  page (tokens should not travel in URLs).
- Added RustSec and npm audit steps to CI.

Verified, not weakened:

- Secret detection/redaction and server re-sanitization still pass all
  differential corpora; stored payloads were asserted not to contain input
  secrets.
- HTML export escaping and its `default-src 'none'` CSP are byte-identical to
  TypeScript.
- SQLite uses prepared statements, hashed delete tokens and timing-safe
  comparison; cross-implementation read/delete works both ways.
- API validation, 700 KB request cap and rate limiting are unchanged.
- Native addon loading uses an explicit deployment path (`process.dlopen`);
  WASM loading is build-time, not user input.

Unresolved:

- Rate limiting remains per-process memory and trusts `X-Forwarded-For`.
  This is deployment-dependent; changing the default would alter behaviour,
  so it is documented instead of silently changed.
- CSP still needs `'unsafe-inline'` for Next's inline bootstrap and theme
  script until a nonce-based setup is implemented.
- `better-sqlite3` install scripts are blocked by this npm policy; runtime
  prebuilds work.
- The native addon path is a trust boundary: whoever controls that environment
  variable controls the process.

### Native / WASM / TypeScript parity

Native Rust: all corpora pass. WASM: 212 complete-output comparisons pass.
TypeScript: all recorded corpora are produced by it and the Vitest suite
passes. Behaviour is aligned across all three for the covered surfaces.

### Production rollout

- Flag off (default): API smoke 25/25, all pages HTTP 200.
- Flag on with a missing addon: falls back to TypeScript, logs the reason,
  API smoke 25/25.
- Flag on with the built addon: log confirms `DevProof Rust core loaded`,
  API smoke 25/25.

### TypeScript modules retained

All of them. No TypeScript module was removed. The retirement criteria
(production WASM integration, verified browser fallback, clean builds) are not
all met: browser WASM is not wired in, and the server Rust path is opt-in. The
TypeScript implementation remains the production default and fallback.

### Quality checks

```
npm ci              0 vulnerabilities
npm test            37 passed (13 files)
npm run typecheck   clean
npm run build       success
cargo test          86 passed
cargo clippy        clean with -D warnings
cargo fmt --check   clean
WASM parity         212 comparisons passed
API smoke           25/25 in all three rollout states
```

### Release readiness

DevProof is **not fully migrated**, and that is intentional. The Rust core is
verified natively and in WASM, the server path is opt-in and tested, and the
TypeScript fallback is intact. Before calling it Rust-powered in production,
the remaining work is: async WASM initialization in the browser with a feature
flag, a nonce-based CSP, a visual regression pass, and a decision about the
rate-limit trust model.

## 15. Stabilization and release preparation

### Browser WASM integration

- `lib/wasm/analysis.ts` loads the wasm-bindgen no-modules glue asynchronously
  after mount, initializes it once, and exposes
  `analyzeLogsWithFallback`. Workspace and report analysis await it; the
  TypeScript engine remains the default and the fallback for a disabled flag,
  missing artifact, init failure or runtime error.
- The loader uses the JS wrappers on the `wasm_bindgen` init function (the
  resolved promise is raw wasm exports), and passes
  `{ module_or_path }` to avoid the deprecated call form.
- `scripts/build-wasm.sh` generates `public/wasm` (gitignored). No artifacts
  are committed.
- Verified in a real Chromium session (Playwright) with
  `NEXT_PUBLIC_DEVPROOF_RUST_WASM=1`: workspace analysis logged
  `DevProof analysis engine: rust-wasm`. WASM corpus parity remains 212/212.

### Nonce-based CSP

- The theme bootstrap moved from an inline script to `public/theme.js`.
- `proxy.ts` issues a per-request nonce CSP for the dynamic `/r/[id]` route;
  static routes keep the inline allowance Next's prerendered bootstrap needs.
- Verified in the production build: the shared-report response contains
  `script-src 'self' 'nonce-...'` with no `unsafe-inline` for scripts, the page
  renders, and the browser reports no CSP console errors (Playwright).
- `style-src` keeps `'unsafe-inline'` because React writes style attributes.
  `'wasm-unsafe-eval'` was added to the static policy because Chromium requires
  it to instantiate WebAssembly; it does not enable JavaScript eval.

### Visual regression

- Playwright (`@playwright/test`, Chromium) captures `/`, `/workspace`,
  `/report`, `/settings` and `/r/[id]` on desktop (1280x900) and mobile
  (390x844), with console-error collection, horizontal-overflow checks, image
  alt checks and screenshot baselines.
- 14 tests passed; the two WASM tests skip unless a flag-on build is used.
- One real regression was found and fixed: the `/report` empty state had no
  `h1`. A mobile navigation assertion was also corrected to query the hidden
  desktop nav by attribute.

### Rate limiting review

Current design: fixed-window, in-memory, per `scope:ip`, 10k bucket cleanup.
It resets on restart and is per instance.

- `X-Forwarded-For` is a client-controlled chain. The leftmost entry is
  spoofable, so `getClientIp` now uses the rightmost (proxy-appended) entry,
  with `x-real-ip` and `local` fallbacks.
- Assumption: a trusted reverse proxy strips inbound XFF and appends the
  observed address. Without a proxy, XFF is untrusted and the limiter degrades
  to a shared bucket.
- Single instance: the in-memory limiter is adequate.
- Multi-instance: limits multiply per instance. Use a shared store only if
  horizontal scaling is required; SQLite is already available for
  single-host multi-process, while a networked store (e.g. Redis) needs a
  demonstrated need. Not added here.
- Further hardening: edge/WAF rate limiting, and per-route limits for read and
  delete as well as publish (already present).

### Full regression

```
npm ci               clean, 0 vulnerabilities
npm test             44 passed (14 files)
npm run typecheck    clean
npm run build        success
npm audit            0 vulnerabilities
cargo test           86 passed
cargo clippy         clean with -D warnings
cargo fmt --check    clean
WASM parity          212 comparisons
Native parity        all corpora
API smoke            25/25 with flags off, missing addon, and addon loaded
Visual regression    14 passed, 2 skipped (WASM needs a flag-on build)
```

### Retained TypeScript fallback

All TypeScript modules remain. The browser WASM path is opt-in and not the
default; the server Rust path is opt-in; TypeScript is still the production
implementation and fallback.

### PR readiness

The branch is ready for review as an incremental, opt-in migration. It is not
claimed as a complete Rust replacement: browser WASM defaults off, the server
path defaults off, and TypeScript has not been retired.
