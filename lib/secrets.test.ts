import { describe, expect, it } from "vitest";
import { scanSecrets } from "@/lib/secrets";
import type { LogSection } from "@/lib/types";

const section: LogSection = {
  id: "sec-1",
  name: "app.log",
  source: "paste",
  content: `2026-11-24T09:41:06.010Z ERROR [api] Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMyJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c
AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
postgres://app_user:SupabaseDevPass123@db.internal:5432/orders
-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC
-----END PRIVATE KEY-----
user@example.com`,
  createdAt: "2026-11-24T09:42:30.000Z",
  bytes: 0,
};

const defaultPrefs = {
  emails: true,
  passwords: true,
  apiKeys: true,
  bearerTokens: true,
  privateKeys: true,
  connectionStrings: true,
  cloudCredentials: true,
  highEntropy: true,
  customPatterns: [],
};

describe("scanSecrets", () => {
  it("detects bearer tokens", () => {
    const result = scanSecrets([section], defaultPrefs);
    const bearer = result.matches.filter((m) => m.category === "token");
    expect(bearer.length).toBeGreaterThan(0);
  });

  it("detects AWS keys", () => {
    const result = scanSecrets([section], defaultPrefs);
    const aws = result.matches.filter((m) => m.category === "cloud");
    expect(aws.length).toBeGreaterThan(0);
  });

  it("detects private keys", () => {
    const result = scanSecrets([section], defaultPrefs);
    const pk = result.matches.filter((m) => m.category === "private_key");
    expect(pk.length).toBeGreaterThan(0);
  });

  it("detects emails", () => {
    const result = scanSecrets([section], defaultPrefs);
    const email = result.matches.filter((m) => m.category === "email");
    expect(email.length).toBeGreaterThan(0);
  });

  it("respects disabled preferences", () => {
    const prefs = { ...defaultPrefs, emails: false };
    const result = scanSecrets([section], prefs);
    const email = result.matches.filter((m) => m.category === "email");
    expect(email.length).toBe(0);
  });

  it("returns empty for empty input", () => {
    const result = scanSecrets([], defaultPrefs);
    expect(result.matches).toEqual([]);
    expect(result.total).toBe(0);
  });
});
