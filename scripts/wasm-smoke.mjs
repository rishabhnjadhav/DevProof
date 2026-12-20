#!/usr/bin/env node
/**
 * Replays the recorded TypeScript corpora through the WASM build.
 *
 *   wasm-bindgen --target nodejs --out-dir /tmp/devproof-wasm \
 *     rust/target/wasm32-unknown-unknown/release/devproof_wasm.wasm
 *   node scripts/wasm-smoke.mjs /tmp/devproof-wasm/devproof_wasm.js
 *
 * The nodejs glue is CommonJS, so it is loaded with createRequire.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const gluePath = process.argv[2];
if (!gluePath) {
  console.error("usage: node scripts/wasm-smoke.mjs <path-to-devproof_wasm.js>");
  process.exit(2);
}
const wasm = require(path.resolve(gluePath));

let checks = 0;
function check(label, actual, expected) {
  checks += 1;
  if (!isDeepStrictEqual(actual, expected)) {
    console.error(`FAIL ${label}`);
    console.error("expected:", JSON.stringify(expected).slice(0, 800));
    console.error("actual:  ", JSON.stringify(actual).slice(0, 800));
    process.exit(1);
  }
}

function readFixture(name) {
  return JSON.parse(fs.readFileSync(path.join(root, "rust/fixtures", name), "utf8"));
}

console.log(`contract v${wasm.contractVersion()}`);

const analysis = readFixture("analysis-corpus.json");
for (const entry of analysis) {
  const actual = JSON.parse(wasm.analyzeLogs(JSON.stringify(entry.sections), entry.result.analyzedAt));
  check(`analysis ${entry.name}`, actual, entry.result);
}
console.log(`analysis: ${analysis.length} cases`);

const secrets = readFixture("secrets-corpus.json");
for (const entry of secrets.scans) {
  const actual = JSON.parse(
    wasm.scanSecrets(JSON.stringify(entry.sections), JSON.stringify(entry.preferences)),
  );
  check(`secrets ${entry.name}`, actual, entry.expected);
}
console.log(`secrets: ${secrets.scans.length} scans`);

const validation = readFixture("validation-corpus.json");
for (const entry of validation.share) {
  const actual = JSON.parse(wasm.validateShareRequest(JSON.stringify(entry.input)));
  check(`validation ${entry.name}`, actual, entry.expected);
}
console.log(`validation: ${validation.share.length} share requests`);

for (const entry of validation.settings) {
  const actual = JSON.parse(wasm.normalizeSettings(JSON.stringify(entry.input)));
  check(`settings ${entry.name}`, actual, entry.expected);
}
console.log(`settings: ${validation.settings.length} cases`);

const exports = readFixture("export-corpus.json");
const preferences = validation.settings.find((entry) => entry.name === "valid-defaults").expected
  .redaction;
for (const entry of exports) {
  for (const format of ["markdown", "json", "html"]) {
    const file = JSON.parse(
      wasm.buildExport(
        format,
        JSON.stringify(entry.input),
        JSON.stringify(preferences),
        "2026-01-01T00:00:00.000Z",
      ),
    );
    check(`export ${entry.name} ${format}`, file.content, entry.outputs[format]);
  }
}
console.log(`exports: ${exports.length} cases x 3 formats`);

const share = readFixture("share-corpus.json");
for (const entry of share) {
  const actual = JSON.parse(
    wasm.sanitizeShareRequest(
      JSON.stringify(entry.input),
      "2026-01-01T00:00:00.000Z",
    ),
  );
  check(`share ${entry.name}`, actual, entry.expected);
}
console.log(`share: ${share.length} sanitizations`);

console.log(`\nWASM parity OK: ${checks} complete-output comparisons`);
