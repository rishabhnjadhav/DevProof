# DevProof Rust core

The Rust workspace that will host DevProof's CPU-bound analysis core while the
Next.js application keeps its UI, routes, SQLite storage and local-first
workflow.

```
rust/
  Cargo.toml                 workspace
  crates/
    devproof-core/           pure library: contracts, analysis, redaction
    devproof-node/           napi-rs adapter (Node.js only)
  fixtures/contracts.json    recorded from the TypeScript implementation
```

## Commands

```bash
cargo test --manifest-path rust/Cargo.toml
cargo fmt --manifest-path rust/Cargo.toml
cargo clippy --manifest-path rust/Cargo.toml --all-targets -- -D warnings
```

From the repository root, `npm run test:rust` and `npm run build:rust` wrap the
same commands.

## Analysis engine

`devproof-core::analysis` is a rule-for-rule port of `lib/analysis.ts`:
level detection, error/warning findings, exception and stack-frame parsing
(JavaScript, Python, Java, .NET, Go, Ruby, generic), timestamp extraction, file
references, repeated-error grouping, related context and every cap/ordering
rule. Regex matching uses [`regress`](https://crates.io/crates/regress), an
ECMAScript-syntax engine, because the TypeScript patterns use lookahead,
backreferences and JavaScript's ASCII `\d`/`\w`/`\b` semantics.

The TypeScript implementation remains the one used by the application.

## Secrets, redaction and validation

- `secrets`: all 28 built-in detectors, custom patterns, preference toggles,
  overlap resolution, per-pattern and per-section caps, masking and
  placeholder filtering.
- `redact`: decision-aware text/section redaction with UTF-16 offsets and
  overlap guards.
- `validation`: Zod-equivalent schemas with exact issue paths, messages and
  ordering, plus `normalizeSettings`.
- `report`: category inference, title/summary suggestions, readiness checks and
  draft creation.
- `export`: Markdown, structured JSON and standalone HTML (byte-identical to
  TypeScript, with the HTML CSP and escaping preserved).
- `share`: independent server-side re-sanitization before storage.
- `store`: SQLite persistence with the same schema, indexes, prepared
  statements, SHA-256 delete-token hashes and timing-safe comparison.

Secret detectors run on `regress`: they use lookbehind, and JavaScript's
ASCII `\d`/`\w`/`\b`, Unicode `\s` and non-`u` case folding must be preserved.
`SecretMatch.start`/`end` are UTF-16 offsets, converted from Rust byte offsets.

Known incompatibility: regex *syntax error text* comes from V8 in TypeScript
and from `regress` in Rust. Validity is identical; the wording is not. The
corpus marks those cases `engine-syntax` and compares the outcome only.

## Differential corpus

`rust/fixtures/analysis-corpus.json` is recorded from the real TypeScript
engine by `scripts/analysis-fixtures.test.ts`. It contains 58 cases (empty
input, malformed lines, every stack flavour, Unicode, CRLF, caps, a 20k-line
section and seeded fuzz cases). The Rust test
`crates/devproof-core/tests/analysis_parity.rs` replays every case and reports
the first differing JSON path.

Phase 4 adds `secrets-corpus.json` (recorded by
`scripts/secrets-fixtures.test.ts`) and `validation-corpus.json` (recorded by
`scripts/validation-fixtures.test.ts`), replayed by `tests/secrets_parity.rs`
and `tests/validation_parity.rs`.

```bash
DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/analysis-fixtures.test.ts
cargo test --manifest-path rust/Cargo.toml -p devproof-core --test analysis_parity
```

A one-off deeper fuzz run is available through
`DEVPROOF_FUZZ_CASES=150 DEVPROOF_FUZZ_LINES=150`.

## Benchmarks

```bash
node scripts/generate-bench-data.mjs
npm test -- scripts/bench-analysis.test.ts
cargo run --release --manifest-path rust/Cargo.toml -p devproof-core \
  --example bench_analysis -- rust/target/bench-data
```

Both harnesses read the same generated datasets, do two warm-up runs and report
the median of repeated runs. After the Phase 3 optimizations the Rust engine is
faster than the TypeScript engine on all five datasets (1.1x-2.6x, from three
benchmark sessions). See `docs/rust-migration.md` for the full before/after
table. The Rust engine is still not wired into the application: the browser
path needs a WASM build, and the Node adapter is only suitable for server-side
work.

### Regex engine classification

| Engine | Patterns | Reason |
| --- | --- | --- |
| Rust `regex` | Every analysis/cleanup/normalization pattern except the two below | Translated ECMAScript semantics (see `matcher.rs` docs) |
| `regress` | `QUOTED_STRING_RE` | Backreference `\1` |
| `regress` | Bracketed timestamp `\[(\d{4}-... [^\]]{0,40})\]` | Bounded repetition counts UTF-16 units in JavaScript |

Two patterns deserve a note:

- `LEVEL_RE` runs on `regex` with the trailing boundary consumed instead of a
  lookahead. `replace_level` replaces only through the level token, so the
  output is identical to the TypeScript replacement.
- `BARE_ERROR_RE`'s lookahead is translated to a consuming suffix because only
  match existence is used.

## Contract fixtures

`rust/fixtures/contracts.json` is generated by the real TypeScript code
(`scripts/contract-fixtures.test.ts`). The Rust test
`crates/devproof-core/tests/contracts.rs` deserializes every recorded payload
into its Rust type and re-serializes it, so a field rename, a changed enum value
or an invented `null` fails immediately.

Re-record only after an intentional contract change:

```bash
DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/contract-fixtures.test.ts
cargo test --manifest-path rust/Cargo.toml
```

## napi-rs evaluation

Result: **works, and is appropriate for Node-only surfaces.** The adapter
exports `coreVersion`, `contractVersion` and typed round-trip validators. It was
built and loaded in Node 26:

```bash
cargo build --manifest-path rust/Cargo.toml -p devproof-node
cp rust/target/debug/libdevproof_node.so /tmp/devproof_node.node
node scripts/check-napi.mjs /tmp/devproof_node.node
```

Constraints found:

- napi-rs is a Node addon; it cannot run in the browser where DevProof does its
  local analysis. Browser adoption would need a WASM build instead.
- The artifact must be renamed from `libdevproof_node.so` to `.node` (or built
  with `@napi-rs/cli`). No extra npm dependency is required for this check.
- Next.js must keep the addon external (`serverExternalPackages`) if it is ever
  imported from a server route.
- Native binaries must not be committed; they are environment-specific.

## Server integration (opt-in)

The Next.js API routes use the Rust core only when `DEVPROOF_RUST_CORE=1`.
With the flag off (the default), production behaviour is the TypeScript
implementation. If the addon fails to load, the routes fall back to TypeScript
and log the reason.

| Variable | Purpose |
| --- | --- |
| `DEVPROOF_RUST_CORE` | `1` enables the Rust validation, sanitization and store paths |
| `DEVPROOF_RUST_NODE` | Path to the built `.node` addon |
| `DEVPROOF_RUST_DEBUG` | `1` logs once when the addon loads |

The addon is loaded with `process.dlopen`, not `require`, because bundlers
rewrite dynamic `require` expressions (verified: Turbopack turned it into a
runtime failure). The data directory and schema are shared with the
`better-sqlite3` implementation; a report written by either side was read and
deleted by the other in the integration check.

```bash
cargo build --release --manifest-path rust/Cargo.toml -p devproof-node
cp rust/target/release/libdevproof_node.so /tmp/devproof_node.node
npm run build
DEVPROOF_DATA_DIR=/tmp/devproof-data DEVPROOF_RUST_CORE=1 \
  DEVPROOF_RUST_NODE=/tmp/devproof_node.node PORT=3100 npm run start
node scripts/api-smoke.mjs http://127.0.0.1:3100
```

## Browser WASM

`crates/devproof-wasm` exposes the pure core through `wasm-bindgen`. The SQLite
store is native-only (`store` Cargo feature, default on); WASM builds use
`--no-default-features`. WASM functions take timestamps from the caller instead
of reading the clock.

```bash
rustup target add wasm32-unknown-unknown
cargo build --manifest-path rust/Cargo.toml -p devproof-wasm \
  --target wasm32-unknown-unknown --release \
  --config 'profile.release.lto=true' \
  --config 'profile.release.opt-level="z"' \
  --config 'profile.release.codegen-units=1'
cargo install wasm-bindgen-cli --version 0.2.130 --locked
wasm-bindgen --target nodejs --out-dir /tmp/devproof-wasm \
  rust/target/wasm32-unknown-unknown/release/devproof_wasm.wasm
node scripts/wasm-smoke.mjs /tmp/devproof-wasm/devproof_wasm.js
```

Measured size: 4.1 MB wasm + 19 KB glue for the default release, 3.0 MB with
the size profile above. ICU4X collation/normalization data dominates. The
module is not wired into the Next client yet: the workspace analysis calls are
synchronous and browser integration needs async initialization. TypeScript
remains the browser path.

## Performance policy

No module is ported just to increase the Rust line count. Each candidate is
benchmarked against the TypeScript implementation on the same corpus first. A
port proceeds only when it shows a meaningful benefit or removes a real class
of bug, and the numbers are recorded in the migration document.
