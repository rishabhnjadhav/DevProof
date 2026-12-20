interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export interface RateLimitResult {
  ok: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  if (buckets.size > MAX_BUCKETS) {
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey);
    }
  }

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    const bucket: Bucket = { count: 1, resetAt: now + windowMs };
    buckets.set(key, bucket);
    return {
      ok: true,
      limit,
      remaining: Math.max(0, limit - 1),
      resetAt: bucket.resetAt,
      retryAfterSeconds: Math.ceil(windowMs / 1_000),
    };
  }

  existing.count += 1;
  const ok = existing.count <= limit;
  return {
    ok,
    limit,
    remaining: Math.max(0, limit - existing.count),
    resetAt: existing.resetAt,
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1_000)),
  };
}

/**
 * Best-effort client address for rate-limit keys.
 *
 * `X-Forwarded-For` is a comma-separated chain that each proxy appends to. The
 * leftmost entry is supplied by the client and is spoofable; the rightmost
 * entry is the address observed by the nearest proxy. We therefore use the
 * rightmost entry. Deployments with several proxies in front of the app should
 * strip inbound XFF at the edge; otherwise every hop must be accounted for.
 *
 * Without a proxy, any XFF header is client-controlled and cannot be trusted.
 * The limiter is still useful in that topology only as a global bucket, which
 * is why the in-memory per-IP design assumes a trusted reverse proxy.
 */
export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const entries = forwarded
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const nearest = entries.at(-1);
    if (nearest) return nearest.slice(0, 100);
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 100);
  return "local";
}

export function rateLimitKey(request: Request, scope: string): string {
  return `${scope}:${getClientIp(request)}`;
}
