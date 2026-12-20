import { describe, expect, it } from "vitest";
import { getClientIp, rateLimit } from "@/lib/server/rate-limit";

function request(headers: Record<string, string>): Request {
  return new Request("http://localhost/api/reports", { headers });
}

describe("getClientIp", () => {
  it("uses the proxy-appended (rightmost) forwarded entry", () => {
    expect(getClientIp(request({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }))).toBe("2.2.2.2");
  });

  it("ignores empty forwarded entries", () => {
    expect(getClientIp(request({ "x-forwarded-for": "1.1.1.1, , 2.2.2.2, " }))).toBe("2.2.2.2");
  });

  it("falls back to x-real-ip", () => {
    expect(getClientIp(request({ "x-real-ip": "3.3.3.3" }))).toBe("3.3.3.3");
  });

  it("falls back to local", () => {
    expect(getClientIp(request({}))).toBe("local");
  });

  it("caps the key length", () => {
    expect(getClientIp(request({ "x-real-ip": "x".repeat(200) })).length).toBe(100);
  });
});

describe("rateLimit", () => {
  it("allows up to the limit and then rejects within a window", () => {
    const key = `test-${Math.random()}`;
    const first = rateLimit(key, 2, 60_000);
    const second = rateLimit(key, 2, 60_000);
    const third = rateLimit(key, 2, 60_000);
    expect(first.ok).toBe(true);
    expect(first.remaining).toBe(1);
    expect(second.ok).toBe(true);
    expect(second.remaining).toBe(0);
    expect(third.ok).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("starts a new window after expiry", () => {
    const key = `test-${Math.random()}`;
    expect(rateLimit(key, 1, 1).ok).toBe(true);
    expect(rateLimit(key, 1, 1).ok).toBe(false);
    const started = Date.now();
    while (Date.now() - started < 5) {
      // wait for the 1ms window to expire
    }
    expect(rateLimit(key, 1, 1).ok).toBe(true);
  });
});
