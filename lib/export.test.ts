import { describe, expect, it } from "vitest";
import { buildExport, buildMarkdown, buildJson, buildStandaloneHtml } from "@/lib/export";
import type { ReportDraft, RedactionSummary, SanitizedSection } from "@/lib/types";

const report: ReportDraft = {
  version: 1,
  title: "Test Report",
  summary: "A test summary",
  category: "runtime",
  errorMessage: "TypeError: something failed",
  stackTrace: "at foo (bar.ts:10:5)",
  reproductionSteps: ["Step 1", "Step 2"],
  expectedBehavior: "It should work",
  actualBehavior: "It failed",
  environment: {
    os: "Linux",
    runtime: "Node 22",
    browser: "",
    appVersion: "",
    deployment: "",
    dependencies: "",
  },
  notes: "Test notes",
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
};

const sections: SanitizedSection[] = [
  {
    sectionId: "sec-1",
    name: "app.log",
    content: "Error at line 10",
    redactions: 1,
  },
];

const summary: RedactionSummary = {
  detected: 1,
  redacted: 1,
  kept: 0,
  byCategory: { token: 1 },
  placeholders: [{ placeholder: "[REDACTED:JWT]", count: 1 }],
};

const input = {
  report,
  sections,
  redactionSummary: summary,
  analysis: null,
};

const prefs = {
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

describe("buildExport", () => {
  it("builds markdown", () => {
    const result = buildExport("markdown", input, prefs);
    expect(result.filename).toBe("test-report.md");
    expect(result.content).toContain("# Test Report");
    expect(result.content).toContain("[REDACTED:JWT]");
  });

  it("builds JSON", () => {
    const result = buildExport("json", input, prefs);
    expect(result.filename).toBe("test-report.json");
    const parsed = JSON.parse(result.content);
    expect(parsed.report.title).toBe("Test Report");
  });

  it("builds standalone HTML", () => {
    const result = buildExport("html", input, prefs);
    expect(result.filename).toBe("test-report.html");
    expect(result.content).toContain("Content-Security-Policy");
    expect(result.content).toContain("default-src 'none'");
    expect(result.content).not.toContain("<script");
  });

  it("escapes HTML in output", () => {
    const html = buildStandaloneHtml(input, prefs);
    expect(html.includes("<script>")).toBe(false);
    expect(html.includes("javascript:")).toBe(false);
  });

  it("sanitizes report fields", () => {
    const markdown = buildMarkdown(input, prefs);
    expect(markdown).toContain("# Test Report");
  });

  it("handles empty title", () => {
    const emptyTitleReport = { ...report, title: "" };
    const emptyInput = { ...input, report: emptyTitleReport };
    const result = buildExport("markdown", emptyInput, prefs);
    expect(result.content).toContain("# Untitled bug report");
  });
});
