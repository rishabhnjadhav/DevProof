import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import type { SharedReportPayload } from "@/lib/types";

interface ReportRow {
  id: string;
  payload: string;
  delete_token_hash: string;
  created_at: number;
  expires_at: number;
  views: number;
}

interface DatabaseGlobal {
  __devproofDb?: Database.Database;
}

const globalForDb = globalThis as unknown as DatabaseGlobal;

function dataDirectory(): string {
  const configured = process.env.DEVPROOF_DATA_DIR?.trim() || ".data";
  return path.resolve(process.cwd(), configured);
}

export function getDatabase(): Database.Database {
  if (globalForDb.__devproofDb) return globalForDb.__devproofDb;

  const directory = dataDirectory();
  fs.mkdirSync(directory, { recursive: true });
  const db = new Database(path.join(directory, "devproof.sqlite"));
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      delete_token_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      views INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS reports_expires_at ON reports(expires_at);
    CREATE INDEX IF NOT EXISTS reports_created_at ON reports(created_at);
  `);
  db.prepare("DELETE FROM reports WHERE expires_at <= ?").run(Date.now());
  globalForDb.__devproofDb = db;
  return db;
}

export function isSharingEnabled(): boolean {
  return (process.env.DEVPROOF_SHARE_ENABLED ?? "true").toLowerCase() !== "false";
}

export function getShareTtlDays(): number {
  const parsed = Number.parseInt(process.env.DEVPROOF_REPORT_TTL_DAYS ?? "30", 10);
  if (!Number.isFinite(parsed)) return 30;
  return Math.min(365, Math.max(1, parsed));
}

export function getMaxStoredReports(): number {
  const parsed = Number.parseInt(process.env.DEVPROOF_MAX_REPORTS ?? "2000", 10);
  if (!Number.isFinite(parsed)) return 2000;
  return Math.min(100_000, Math.max(10, parsed));
}

export function hashDeleteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createReportId(): string {
  return randomBytes(16).toString("base64url");
}

export function createDeleteToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface CreatedReport {
  id: string;
  createdAt: number;
  expiresAt: number;
}

export function insertReport(
  payload: SharedReportPayload,
  deleteToken: string,
  ttlDays: number,
): CreatedReport {
  const db = getDatabase();
  const id = createReportId();
  const createdAt = Date.now();
  const expiresAt = createdAt + ttlDays * 24 * 60 * 60 * 1_000;
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, "utf8") > 600_000) {
    throw new Error("Sanitized report is too large to store.");
  }

  const insert = db.transaction(() => {
    db.prepare(
      "INSERT INTO reports (id, payload, delete_token_hash, created_at, expires_at, views) VALUES (?, ?, ?, ?, ?, 0)",
    ).run(id, serialized, hashDeleteToken(deleteToken), createdAt, expiresAt);

    const max = getMaxStoredReports();
    const count = (db.prepare("SELECT COUNT(*) AS count FROM reports").get() as { count: number }).count;
    if (count > max) {
      db.prepare(
        "DELETE FROM reports WHERE id IN (SELECT id FROM reports ORDER BY created_at ASC LIMIT ?)",
      ).run(count - max);
    }
  });
  insert();
  return { id, createdAt, expiresAt };
}

export function getReport(id: string): { payload: SharedReportPayload; createdAt: number; expiresAt: number; views: number } | null {
  const db = getDatabase();
  const row = db.prepare("SELECT * FROM reports WHERE id = ?").get(id) as ReportRow | undefined;
  if (!row) return null;
  if (row.expires_at <= Date.now()) {
    db.prepare("DELETE FROM reports WHERE id = ?").run(id);
    return null;
  }
  try {
    const payload = JSON.parse(row.payload) as SharedReportPayload;
    db.prepare("UPDATE reports SET views = views + 1 WHERE id = ?").run(id);
    return { payload, createdAt: row.created_at, expiresAt: row.expires_at, views: row.views + 1 };
  } catch {
    db.prepare("DELETE FROM reports WHERE id = ?").run(id);
    return null;
  }
}

export type DeleteResult = "deleted" | "not_found" | "forbidden";

export function deleteReport(id: string, deleteToken: string): DeleteResult {
  const db = getDatabase();
  const row = db.prepare("SELECT id, delete_token_hash, expires_at FROM reports WHERE id = ?").get(id) as
    | Pick<ReportRow, "id" | "delete_token_hash" | "expires_at">
    | undefined;
  if (!row || row.expires_at <= Date.now()) {
    if (row) db.prepare("DELETE FROM reports WHERE id = ?").run(id);
    return "not_found";
  }
  const provided = Buffer.from(hashDeleteToken(deleteToken), "utf8");
  const expected = Buffer.from(row.delete_token_hash, "utf8");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return "forbidden";
  }
  db.prepare("DELETE FROM reports WHERE id = ?").run(id);
  return "deleted";
}

export function countReports(): number {
  const db = getDatabase();
  return (db.prepare("SELECT COUNT(*) AS count FROM reports").get() as { count: number }).count;
}

export function checkDatabase(): boolean {
  try {
    getDatabase().prepare("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}
