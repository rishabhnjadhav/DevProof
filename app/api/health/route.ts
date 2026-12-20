import { checkDatabase, countReports, isSharingEnabled } from "@/lib/server/db";
import { jsonResponse } from "@/lib/server/http";
import {
  checkDatabaseWithRust,
  countReportsWithRust,
  loadRustCore,
} from "@/lib/server/rust-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  const rust = loadRustCore();
  let databaseOk = false;
  let reports: number | null = null;
  try {
    databaseOk = rust ? checkDatabaseWithRust(rust) : checkDatabase();
    if (databaseOk) reports = rust ? countReportsWithRust(rust) : countReports();
  } catch {
    databaseOk = false;
  }
  return jsonResponse(
    {
      ok: databaseOk,
      app: "devproof",
      sharing: isSharingEnabled(),
      database: databaseOk ? "sqlite" : "unavailable",
      reports,
    },
    databaseOk ? 200 : 503,
  );
}
