#!/usr/bin/env node
/**
 * End-to-end API smoke test against a running DevProof server.
 *
 *   node scripts/api-smoke.mjs http://127.0.0.1:3100
 *
 * Exercises health, invalid publish, publish, read, unauthorized delete,
 * authorized delete and post-delete 404. Works with the TypeScript path and
 * with `DEVPROOF_RUST_CORE=1`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const validation = JSON.parse(
  fs.readFileSync(path.join(root, "rust/fixtures/validation-corpus.json"), "utf8"),
);
const valid = validation.share.find((entry) => entry.name === "valid").input;

let checks = 0;
function check(condition, label, detail) {
  checks += 1;
  if (!condition) {
    console.error(`FAIL ${label}${detail ? `: ${detail}` : ""}`);
    process.exit(1);
  }
  console.log(`PASS ${label}`);
}

async function request(pathname, options) {
  const response = await fetch(`${base}${pathname}`, options);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body, headers: response.headers };
}

const health = await request("/api/health");
check(health.status === 200, "health returns 200", `${health.status}`);
check(health.body?.ok === true, "health reports the database", JSON.stringify(health.body));
check(health.body?.database === "sqlite", "health reports sqlite");
check(typeof health.body?.reports === "number", "health reports a report count");

const invalid = await request("/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: "{}",
});
check(invalid.status === 422, "invalid publish returns 422", `${invalid.status}`);
check(invalid.body?.error?.code === "invalid_report", "invalid publish error code");
check(Array.isArray(invalid.body?.error?.details), "invalid publish includes details");

const published = await request("/api/reports", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(valid),
});
check(published.status === 201, "publish returns 201", `${published.status} ${JSON.stringify(published.body)}`);
const { id, url, deleteToken, createdAt, expiresAt, serverRedactions } = published.body ?? {};
check(typeof id === "string" && id.length >= 16, "publish returns an id");
check(typeof url === "string" && url.endsWith(`/r/${id}`), "publish returns a share URL");
check(typeof deleteToken === "string" && deleteToken.length >= 20, "publish returns a delete token");
check(!Number.isNaN(Date.parse(createdAt)), "publish returns createdAt");
check(!Number.isNaN(Date.parse(expiresAt)), "publish returns expiresAt");
check(typeof serverRedactions === "number", "publish returns serverRedactions");

const read = await request(`/api/reports/${id}`);
check(read.status === 200, "read returns 200", `${read.status}`);
check(read.body?.id === id, "read returns the same id");
check(read.body?.views === 1, "read increments views");
check(read.body?.payload?.report?.title === valid.report.title, "read preserves the title");
check(
  read.body?.payload?.logs?.length === valid.logs.length,
  "read preserves the log count",
);

const forbidden = await request(`/api/reports/${id}`, {
  method: "DELETE",
  headers: { "x-devproof-delete-token": "wrong-token-wrong-token" },
});
check(forbidden.status === 403, "wrong delete token returns 403", `${forbidden.status}`);
check(forbidden.body?.error?.code === "forbidden", "wrong delete token error code");

const deleted = await request(`/api/reports/${id}`, {
  method: "DELETE",
  headers: { "x-devproof-delete-token": deleteToken },
});
check(deleted.status === 200, "delete returns 200", `${deleted.status}`);
check(deleted.body?.deleted === true, "delete returns deleted");

const gone = await request(`/api/reports/${id}`);
check(gone.status === 404, "deleted report returns 404", `${gone.status}`);
const goneAgain = await request(`/api/reports/${id}`, {
  method: "DELETE",
  headers: { "x-devproof-delete-token": deleteToken },
});
check(goneAgain.status === 404, "second delete returns 404", `${goneAgain.status}`);

console.log(`\n${checks} checks passed against ${base}`);
