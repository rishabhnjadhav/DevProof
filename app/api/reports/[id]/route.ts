import { deleteReport, getReport } from "@/lib/server/db";
import { errorResponse, jsonResponse } from "@/lib/server/http";
import { rateLimit, rateLimitKey } from "@/lib/server/rate-limit";
import {
  deleteReportWithRust,
  getReportWithRust,
  loadRustCore,
} from "@/lib/server/rust-core";
import { deleteTokenSchema, reportIdSchema } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const limit = rateLimit(rateLimitKey(request, "reports:read"), 240, 60 * 1_000);
  if (!limit.ok) {
    return errorResponse(429, "rate_limited", "Too many requests. Please try again shortly.", {
      headers: { "Retry-After": String(limit.retryAfterSeconds) },
    });
  }

  const { id } = await context.params;
  const parsedId = reportIdSchema.safeParse(id);
  if (!parsedId.success) {
    return errorResponse(404, "not_found", "This report does not exist or has expired.");
  }

  try {
    const rust = loadRustCore();
    const report = rust ? getReportWithRust(rust, parsedId.data) : getReport(parsedId.data);
    if (!report) {
      return errorResponse(404, "not_found", "This report does not exist or has expired.");
    }
    return jsonResponse({
      id: parsedId.data,
      createdAt: new Date(report.createdAt).toISOString(),
      expiresAt: new Date(report.expiresAt).toISOString(),
      views: report.views,
      payload: report.payload,
    });
  } catch {
    return errorResponse(503, "sharing_unavailable", "The shared report store is unavailable.");
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  const limit = rateLimit(rateLimitKey(request, "reports:delete"), 30, 60 * 60 * 1_000);
  if (!limit.ok) {
    return errorResponse(429, "rate_limited", "Too many deletion attempts. Please try again later.", {
      headers: { "Retry-After": String(limit.retryAfterSeconds) },
    });
  }

  const { id } = await context.params;
  const parsedId = reportIdSchema.safeParse(id);
  if (!parsedId.success) {
    return errorResponse(404, "not_found", "This report does not exist or has expired.");
  }

  const token = request.headers.get("x-devproof-delete-token");
  const parsedToken = deleteTokenSchema.safeParse(token ?? "");
  if (!parsedToken.success) {
    return errorResponse(403, "forbidden", "A valid deletion key is required.");
  }

  try {
    const rust = loadRustCore();
    const result = rust
      ? deleteReportWithRust(rust, parsedId.data, parsedToken.data)
      : deleteReport(parsedId.data, parsedToken.data);
    if (result === "deleted") return jsonResponse({ deleted: true });
    if (result === "forbidden") {
      return errorResponse(403, "forbidden", "The deletion key is not valid for this report.");
    }
    return errorResponse(404, "not_found", "This report does not exist or has expired.");
  } catch {
    return errorResponse(503, "sharing_unavailable", "The shared report store is unavailable.");
  }
}
