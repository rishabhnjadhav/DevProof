#!/usr/bin/env node
/**
 * Replays the recorded contract fixtures through the napi-rs adapter.
 *
 * Usage:
 *   cargo build --manifest-path rust/Cargo.toml -p devproof-node
 *   cp rust/target/debug/libdevproof_node.so /tmp/devproof_node.node
 *   node scripts/check-napi.mjs /tmp/devproof_node.node
 *
 * The adapter is Node-only on purpose: the browser pipeline stays local-first
 * TypeScript until a WASM spike proves a benefit.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";

const require = createRequire(import.meta.url);
const nativePath = process.argv[2];
if (!nativePath) {
  console.error("usage: node scripts/check-napi.mjs <path-to-devproof_node.node>");
  process.exit(2);
}

const native = require(nativePath);
const fixtures = JSON.parse(
  readFileSync(new URL("../rust/fixtures/contracts.json", import.meta.url), "utf8"),
);

const checks = [
  ["analysis", "roundtripAnalysisJson"],
  ["scan", "roundtripSecretScanJson"],
  ["redaction", "roundtripRedactionJson"],
  ["report", "roundtripReportJson"],
  ["sharedReport", "roundtripSharedReportJson"],
];

console.log(`devproof-node ${native.coreVersion()} · contract v${native.contractVersion()}`);
for (const [key, fn] of checks) {
  const output = JSON.parse(native[fn](JSON.stringify(fixtures[key])));
  if (!isDeepStrictEqual(output, fixtures[key])) {
    console.error(`✗ ${key} did not round-trip through ${fn}`);
    process.exit(1);
  }
  console.log(`✓ ${key} via ${fn}`);
}
console.log("napi-rs adapter OK");
