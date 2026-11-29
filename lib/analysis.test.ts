import { describe, expect, it } from "vitest";
import { analyzeLogs } from "@/lib/analysis";
import { inferCategory } from "@/lib/report";
import type { LogSection } from "@/lib/types";

const section: LogSection = {
  id: "sec-1",
  name: "app.log",
  source: "paste",
  content: `2026-11-24T09:41:15.441Z ERROR [api] POST /v1/orders failed
TypeError: Cannot read properties of undefined (reading 'total')
    at calculateTotal (src/orders/pricing.ts:84:19)
    at async createOrder (src/orders/service.ts:142:11)
2026-11-24T09:41:15.901Z WARN [retry] upstream payment gateway slow (attempt 1/3)`,
  createdAt: "2026-11-24T09:42:30.000Z",
  bytes: 0,
};

describe("analyzeLogs", () => {
  it("detects errors and stack frames", () => {
    const result = analyzeLogs([section]);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.frames.length).toBeGreaterThan(0);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it("preserves original content", () => {
    const result = analyzeLogs([section]);
    const sec = result.sections.find((s) => s.sectionId === section.id);
    expect(sec?.lineCount).toBeGreaterThan(0);
  });

  it("detects timestamps", () => {
    const result = analyzeLogs([section]);
    expect(result.timestamps.length).toBeGreaterThan(0);
  });

  it("returns empty result for empty input", () => {
    const result = analyzeLogs([]);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.frames).toEqual([]);
  });
});

describe("inferCategory", () => {
  const mixedSection: LogSection = {
    id: "sec-1",
    name: "app.log",
    source: "paste",
    content: `2026-11-24T09:41:15.441Z ERROR [api] POST /v1/orders failed
TypeError: Cannot read properties of undefined (reading 'total')
    at calculateTotal (src/orders/pricing.ts:84:19)
2026-11-24T09:41:15.901Z ERROR [auth] token refresh failed: 401 Unauthorized`,
    createdAt: "2026-11-24T09:42:30.000Z",
    bytes: 0,
  };

  it("infers runtime from primary TypeError, not downstream 401 authentication error", () => {
    const analysis = analyzeLogs([mixedSection]);
    const category = inferCategory(analysis);
    expect(category.category).toBe("runtime");
  });

  it("infers authentication when primary error is a 401", () => {
    const authSection: LogSection = {
      id: "sec-2",
      name: "auth.log",
      source: "paste",
      content: `2026-11-24T09:41:15.901Z ERROR [auth] token refresh failed: 401 Unauthorized
2026-11-24T09:41:16.010Z ERROR [api] POST /v1/orders failed`,
      createdAt: "2026-11-24T09:42:30.000Z",
      bytes: 0,
    };
    const analysis = analyzeLogs([authSection]);
    const category = inferCategory(analysis);
    expect(category.category).toBe("authentication");
  });

  it("returns unknown when no errors are detected", () => {
    const cleanSection: LogSection = {
      id: "sec-3",
      name: "clean.log",
      source: "paste",
      content: "2026-11-24T09:41:12.884Z INFO  [api] starting order-service v2.4.0\n",
      createdAt: "2026-11-24T09:42:30.000Z",
      bytes: 0,
    };
    const analysis = analyzeLogs([cleanSection]);
    const category = inferCategory(analysis);
    expect(category.category).toBe("unknown");
  });
});
