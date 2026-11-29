export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
} as const;

export function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE_HEADERS, ...headers },
  });
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function errorResponse(
  status: number,
  code: string,
  message: string,
  options: { details?: unknown; headers?: Record<string, string> } = {},
): Response {
  const body: ApiErrorBody = { error: { code, message } };
  if (options.details !== undefined) body.error.details = options.details;
  return jsonResponse(body, status, options.headers);
}

export function tooManyRequests(retryAfterSeconds: number): Response {
  return errorResponse(429, "rate_limited", "Too many requests. Please try again shortly.", {
    headers: { "Retry-After": String(retryAfterSeconds) },
  });
}

export type BodyResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: Response };

export async function readJsonBody<T = unknown>(
  request: Request,
  maxBytes: number,
): Promise<BodyResult<T>> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return {
      ok: false,
      response: errorResponse(413, "payload_too_large", "The request body is too large."),
    };
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return {
      ok: false,
      response: errorResponse(400, "invalid_body", "The request body could not be read."),
    };
  }

  if (new TextEncoder().encode(text).length > maxBytes) {
    return {
      ok: false,
      response: errorResponse(413, "payload_too_large", "The request body is too large."),
    };
  }

  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return {
      ok: false,
      response: errorResponse(400, "invalid_json", "The request body must be valid JSON."),
    };
  }
}

export function shareOrigin(request: Request): string {
  const configured = process.env.DEVPROOF_BASE_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      return url.origin;
    } catch {
      // Fall through to the request origin when the configured URL is invalid.
    }
  }
  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

export function formatZodIssues(issues: { path: PropertyKey[]; message: string }[]): string[] {
  return issues.slice(0, 8).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.map(String).join(".") : "body";
    return `${path}: ${issue.message}`;
  });
}
