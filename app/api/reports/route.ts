import { LIMITS } from "@/lib/constants";
import {
  createDeleteToken,
  createReportId,
  getMaxStoredReports,
  getShareTtlDays,
  insertReport,
  isSharingEnabled,
} from "@/lib/server/db";
import {
  errorResponse,
  formatZodIssues,
  jsonResponse,
  readJsonBody,
  shareOrigin,
  tooManyRequests,
} from "@/lib/server/http";
import { rateLimit, rateLimitKey } from "@/lib/server/rate-limit";
import {
  insertReportWithRust,
  loadRustCore,
  sanitizeShareRequestWithRust,
  validateShareRequestWithRust,
} from "@/lib/server/rust-core";
import { sanitizeShareRequest } from "@/lib/server/share";
import { shareRequestSchema, type ShareRequest } from "@/lib/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_REQUEST_BYTES = 700_000;

export async function POST(request: Request): Promise<Response> {
  if (!isSharingEnabled()) {
    return errorResponse(
      503,
      "sharing_disabled",
      "Sharing is not configured on this deployment. Local exports are still available.",
    );
  }

  const limit = rateLimit(rateLimitKey(request, "reports:create"), 10, 60 * 60 * 1_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const body = await readJsonBody(request, MAX_REQUEST_BYTES);
  if (!body.ok) return body.response;

  const rust = loadRustCore();
  let shareRequest: ShareRequest;
  if (rust) {
    const validated = validateShareRequestWithRust(rust, body.data);
    if (!validated.ok) {
      return errorResponse(422, "invalid_report", "The report could not be published because it is invalid.", {
        details: validated.details,
      });
    }
    shareRequest = validated.data;
  } else {
    const parsed = shareRequestSchema.safeParse(body.data);
    if (!parsed.success) {
      return errorResponse(422, "invalid_report", "The report could not be published because it is invalid.", {
        details: formatZodIssues(parsed.error.issues),
      });
    }
    shareRequest = parsed.data;
  }

  if (shareRequest.report.title.trim().length === 0) {
    return errorResponse(422, "missing_title", "A bug title is required before publishing.");
  }

  let sanitized;
  try {
    sanitized = rust
      ? sanitizeShareRequestWithRust(rust, shareRequest)
      : sanitizeShareRequest(shareRequest);
  } catch {
    return errorResponse(
      422,
      "sanitization_failed",
      "The report could not be safely sanitized. Nothing was published.",
    );
  }

  const deleteToken = createDeleteToken();
  try {
    const created = rust
      ? insertReportWithRust(
          rust,
          createReportId(),
          sanitized.payload,
          deleteToken,
          getShareTtlDays(),
          getMaxStoredReports(),
        )
      : insertReport(sanitized.payload, deleteToken, getShareTtlDays());
    const origin = shareOrigin(request);
    if (!origin) {
      return errorResponse(
        503,
        "origin_unavailable",
        "A public share URL could not be determined. Nothing was published.",
      );
    }
    const url = `${origin.replace(/\/$/, "")}/r/${created.id}`;
    return jsonResponse(
      {
        id: created.id,
        url,
        deleteToken,
        createdAt: new Date(created.createdAt).toISOString(),
        expiresAt: new Date(created.expiresAt).toISOString(),
        serverRedactions: sanitized.serverRedactions,
      },
      201,
      {
        Location: `/r/${created.id}`,
        "X-RateLimit-Limit": String(limit.limit),
        "X-RateLimit-Remaining": String(limit.remaining),
      },
    );
  } catch (error) {
    console.error("DevProof share failed:", error instanceof Error ? error.message : "unknown error");
    return errorResponse(
      503,
      "sharing_unavailable",
      "Sharing is unavailable right now. The report was not published.",
    );
  }
}

export function GET(): Response {
  return errorResponse(405, "method_not_allowed", "Use POST to publish a report.", {
    headers: { Allow: "POST" },
  });
}

export function PUT(): Response {
  return errorResponse(405, "method_not_allowed", "Use POST to publish a report.", {
    headers: { Allow: "POST" },
  });
}

export function DELETE(): Response {
  return errorResponse(405, "method_not_allowed", "Report deletion requires a report ID.", {
    headers: { Allow: "POST" },
  });
}
