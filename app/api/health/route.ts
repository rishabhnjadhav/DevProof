import { checkDatabase, countReports, isSharingEnabled } from "@/lib/server/db";
import { jsonResponse } from "@/lib/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function GET(): Response {
  const databaseOk = checkDatabase();
  return jsonResponse(
    {
      ok: databaseOk,
      app: "devproof",
      sharing: isSharingEnabled(),
      database: databaseOk ? "sqlite" : "unavailable",
      reports: databaseOk ? countReports() : null,
    },
    databaseOk ? 200 : 503,
  );
}
