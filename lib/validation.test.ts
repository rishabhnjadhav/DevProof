import { describe, expect, it } from "vitest";
import { normalizeSettings, shareRequestSchema } from "@/lib/validation";
import type { AppSettings } from "@/lib/types";

describe("normalizeSettings", () => {
  it("returns defaults for null input", () => {
    const settings = normalizeSettings(null);
    expect(settings.theme).toBe("system");
    expect(settings.redaction.emails).toBe(true);
    expect(settings.files.maxFileSizeMb).toBe(2);
  });

  it("normalizes invalid theme to system", () => {
    const settings = normalizeSettings({ theme: "invalid" as unknown });
    expect(settings.theme).toBe("system");
  });

  it("clamps file limits", () => {
    const settings = normalizeSettings({
      files: { maxFileSizeMb: 999, maxTotalSizeMb: 999, maxSections: 999 },
    } as unknown);
    expect(settings.files.maxFileSizeMb).toBe(5);
    expect(settings.files.maxTotalSizeMb).toBe(12);
    expect(settings.files.maxSections).toBe(20);
  });
});

describe("shareRequestSchema", () => {
  it("validates a valid share request", () => {
    const result = shareRequestSchema.safeParse({
      report: {
        version: 1,
        title: "Test",
        summary: "Summary",
        category: "runtime",
        errorMessage: "Error",
        stackTrace: "Stack",
        reproductionSteps: ["Step 1"],
        expectedBehavior: "Expected",
        actualBehavior: "Actual",
        environment: {
          os: "Linux",
          runtime: "Node",
          browser: "",
          appVersion: "",
          deployment: "",
          dependencies: "",
        },
        notes: "",
        includeLogs: true,
        includedSectionIds: ["sec-1"],
        createdAt: "2026-11-24T09:42:30.000Z",
        updatedAt: "2026-11-24T09:42:30.000Z",
        source: {
          sectionNames: ["app.log"],
          analyzedAt: "2026-11-24T09:42:30.000Z",
          errorCount: 1,
          warningCount: 0,
        },
      },
      logs: [{ name: "app.log", content: "Error log", redactions: 1 }],
      redactionSummary: {
        detected: 1,
        redacted: 1,
        kept: 0,
        byCategory: {},
        placeholders: [],
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects empty title", () => {
    const result = shareRequestSchema.safeParse({
      report: {
        version: 1,
        title: "",
        summary: "Summary",
        category: "runtime",
        errorMessage: "Error",
        stackTrace: "Stack",
        reproductionSteps: [],
        expectedBehavior: "Expected",
        actualBehavior: "Actual",
        environment: {
          os: "Linux",
          runtime: "Node",
          browser: "",
          appVersion: "",
          deployment: "",
          dependencies: "",
        },
        notes: "",
        includeLogs: true,
        includedSectionIds: ["sec-1"],
        createdAt: "2026-11-24T09:42:30.000Z",
        updatedAt: "2026-11-24T09:42:30.000Z",
        source: {
          sectionNames: ["app.log"],
          analyzedAt: "2026-11-24T09:42:30.000Z",
          errorCount: 1,
          warningCount: 0,
        },
      },
      logs: [{ name: "app.log", content: "Error log", redactions: 1 }],
      redactionSummary: {
        detected: 1,
        redacted: 1,
        kept: 0,
        byCategory: {},
        placeholders: [],
      },
    });
    expect(result.success).toBe(false);
  });
});
