#!/usr/bin/env node
/**
 * Generates identical benchmark datasets for the TypeScript and Rust engines.
 *
 *   node scripts/generate-bench-data.mjs [outputDir]
 *
 * Default output: rust/target/bench-data (gitignored).
 */
import fs from "node:fs";
import path from "node:path";

const output = process.argv[2] ?? "rust/target/bench-data";

function mulberry32(seed) {
  let state = seed;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const MIXED = [
  "2026-11-24T09:41:12.884Z INFO  [api] starting order-service v2.4.0",
  "2026-11-24T09:41:13.102Z DEBUG [db] connecting postgres://app_user:pass@db.internal:5432/orders",
  "2026-11-24T09:41:15.441Z ERROR [api] POST /v1/orders failed",
  "TypeError: Cannot read properties of undefined (reading 'total')",
  "    at calculateTotal (src/orders/pricing.ts:84:19)",
  "    at async createOrder (src/orders/service.ts:142:11)",
  "2026-11-24T09:41:15.442Z WARN  [retry] upstream payment gateway slow (attempt 1/3)",
  "2026-11-24T09:41:15.901Z ERROR [auth] token refresh failed: 401 Unauthorized",
  "HTTP/1.1 503 Service Unavailable",
  '  File "/srv/app/main.py", line 10, in <module>',
  "\tat com.acme.Service.run(Service.java:42)",
  "   at Foo.Bar() in C:\\src\\Foo.cs:line 42",
  "    at /home/me/main.go:12 +0x1d",
  "\tfrom app.rb:12:in `foo'",
  "see src/app/main.ts:12:4 and user@example.com",
  "Traceback (most recent call last):",
  "ValueError: bad value",
  "Uncaught Error: boom",
  "09:41:15 INFO tick",
  "Nov 24 09:41:15 host app[123]: started",
];

function section(id, lineCount, seed, pool = MIXED) {
  const random = mulberry32(seed);
  const lines = Array.from({ length: lineCount }, () => pool[Math.floor(random() * pool.length)]);
  const content = lines.join("\n");
  return {
    id,
    name: `${id}.log`,
    source: "paste",
    content,
    createdAt: "2026-11-24T09:42:30.000Z",
    bytes: Buffer.byteLength(content),
  };
}

const repeatedPool = Array.from(
  { length: 40 },
  (_, index) =>
    `2026-11-24T09:41:15.441Z ERROR [worker] job ${index} failed: TypeError: Cannot read properties of undefined (reading 'total')\n    at processOrder (src/worker/process.ts:38:7)\n    at async run (src/worker/run.ts:12:3)`,
).join("\n").split("\n");

const stackPool = Array.from(
  { length: 80 },
  (_, index) =>
    index % 20 === 0
      ? `TypeError: frame batch ${index / 20} failed`
      : `    at level${index} (src/deep/module${index % 17}.ts:${index + 1}:${(index % 9) + 1})`,
);

const datasets = {
  small: [section("small", 50, 1)],
  medium: [section("medium-a", 1_500, 2), section("medium-b", 1_500, 3)],
  large: [section("large-a", 10_000, 4), section("large-b", 10_000, 5)],
  repeated: [section("repeated", 8_000, 6, repeatedPool)],
  stack: [section("stack", 8_000, 7, stackPool)],
};

fs.mkdirSync(output, { recursive: true });
for (const [name, sections] of Object.entries(datasets)) {
  const file = path.join(output, `${name}.json`);
  fs.writeFileSync(file, `${JSON.stringify(sections, null, 2)}\n`);
  const bytes = sections.reduce((total, entry) => total + entry.bytes, 0);
  console.log(`${name.padEnd(9)} ${String(sections.length).padStart(2)} sections  ${(bytes / 1048576).toFixed(2)} MiB  ${file}`);
}
