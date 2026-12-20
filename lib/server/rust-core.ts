import path from "node:path";
import type { ShareRequest } from "@/lib/validation";
import type { SharedReportPayload } from "@/lib/types";

/**
 * Optional bridge to the Rust core.
 *
 * Disabled by default. Set `DEVPROOF_RUST_CORE=1` and point
 * `DEVPROOF_RUST_NODE` at a built napi addon (or use the default release
 * artifact path). Any load failure falls back to the TypeScript path.
 */
export interface RustCore {
  validateShareRequestJson(input: string): string;
  sanitizeShareRequestJson(input: string, sharedAt?: string | null): string;
  storeInsertReport(
    dataDir: string,
    id: string,
    payloadJson: string,
    deleteToken: string,
    ttlDays: number,
    maxReports: number,
  ): string;
  storeGetReport(dataDir: string, id: string): string | null;
  storeDeleteReport(
    dataDir: string,
    id: string,
    deleteToken: string,
  ): "deleted" | "not_found" | "forbidden";
  storeCountReports(dataDir: string): number;
  storeCheckDatabase(dataDir: string): boolean;
}

export interface RustStoredReport {
  payload: SharedReportPayload;
  createdAt: number;
  expiresAt: number;
  views: number;
}

export interface RustSanitizedShare {
  payload: SharedReportPayload;
  serverRedactions: number;
}

let cached: RustCore | null | undefined;

export function rustCoreEnabled(): boolean {
  return process.env.DEVPROOF_RUST_CORE === "1";
}

export function loadRustCore(): RustCore | null {
  if (!rustCoreEnabled()) return null;
  if (cached !== undefined) return cached;
  try {
    const modulePath = process.env.DEVPROOF_RUST_NODE
      ? path.resolve(process.env.DEVPROOF_RUST_NODE)
      : path.join(process.cwd(), "rust/target/release/libdevproof_node.so");
    // `process.dlopen` loads the addon without a bundler-visible `require`
    // expression. The path is deployment configuration, never user input.
    const addon: { exports: RustCore } = { exports: {} as RustCore };
    process.dlopen(addon, modulePath);
    cached = addon.exports;
    if (process.env.DEVPROOF_RUST_DEBUG === "1") {
      console.info(`DevProof Rust core loaded from ${modulePath}`);
    }
  } catch (error) {
    console.error(
      "DevProof Rust core unavailable; using the TypeScript implementation.",
      error instanceof Error ? error.message : "unknown error",
    );
    cached = null;
  }
  return cached;
}

/** Same resolution as `dataDirectory()` in `lib/server/db.ts`. */
export function rustDataDirectory(): string {
  const configured = process.env.DEVPROOF_DATA_DIR?.trim() || ".data";
  return path.resolve(process.cwd(), configured);
}

export type RustValidation =
  | { ok: true; data: ShareRequest }
  | { ok: false; details: string[] };

export function validateShareRequestWithRust(
  core: RustCore,
  input: unknown,
): RustValidation {
  const outcome = JSON.parse(core.validateShareRequestJson(JSON.stringify(input))) as
    | { ok: true; data: ShareRequest }
    | { ok: false; issues: { path: string[]; message: string }[] };
  if (outcome.ok) return { ok: true, data: outcome.data };
  return {
    ok: false,
    details: outcome.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "body"}: ${issue.message}`),
  };
}

export function sanitizeShareRequestWithRust(
  core: RustCore,
  request: ShareRequest,
): RustSanitizedShare {
  return JSON.parse(core.sanitizeShareRequestJson(JSON.stringify(request))) as RustSanitizedShare;
}

export function insertReportWithRust(
  core: RustCore,
  id: string,
  payload: SharedReportPayload,
  deleteToken: string,
  ttlDays: number,
  maxReports: number,
): { id: string; createdAt: number; expiresAt: number } {
  const stored = JSON.parse(
    core.storeInsertReport(
      rustDataDirectory(),
      id,
      JSON.stringify(payload),
      deleteToken,
      ttlDays,
      maxReports,
    ),
  ) as { createdAt: number; expiresAt: number };
  return { id, ...stored };
}

export function getReportWithRust(core: RustCore, id: string): RustStoredReport | null {
  const raw = core.storeGetReport(rustDataDirectory(), id);
  return raw ? (JSON.parse(raw) as RustStoredReport) : null;
}

export function deleteReportWithRust(
  core: RustCore,
  id: string,
  deleteToken: string,
): "deleted" | "not_found" | "forbidden" {
  return core.storeDeleteReport(rustDataDirectory(), id, deleteToken);
}

export function countReportsWithRust(core: RustCore): number {
  return core.storeCountReports(rustDataDirectory());
}

export function checkDatabaseWithRust(core: RustCore): boolean {
  return core.storeCheckDatabase(rustDataDirectory());
}
