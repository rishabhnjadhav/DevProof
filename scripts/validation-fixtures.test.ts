/**
 * Records the Phase 4 validation corpus from the real TypeScript schemas.
 *
 * Cases store the input and either the parsed output or the first eight Zod
 * issues as `{ path, message }`. The Rust port must reproduce both.
 *
 * To re-record after an intentional change:
 *   DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/validation-fixtures.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/constants";
import type { ReportDraft } from "@/lib/types";
import {
  customPatternSchema,
  deleteTokenSchema,
  normalizeSettings,
  reportIdSchema,
  shareRequestSchema,
} from "@/lib/validation";

const FIXTURE_PATH = fileURLToPath(new URL("../rust/fixtures/validation-corpus.json", import.meta.url));

const validReport: ReportDraft = {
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
};

const validRequest = {
  report: validReport,
  logs: [{ name: "app.log", content: "Error log", redactions: 1 }],
  redactionSummary: { detected: 1, redacted: 1, kept: 0, byCategory: {}, placeholders: [] },
};

const customPattern = {
  id: "custom-1",
  name: "Internal ticket",
  pattern: "DEV-[0-9]{4}",
  flags: "gi",
  enabled: true,
  createdAt: "2026-11-24T09:42:30.000Z",
};

interface Captured {
  ok: boolean;
  data?: unknown;
  issues?: { path: string[]; message: string }[];
}

function capture(schema: { safeParse: (input: unknown) => any }, input: unknown): Captured {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    issues: result.error.issues
      .slice(0, 8)
      .map((issue: any) => ({ path: issue.path.map(String), message: issue.message })),
  };
}

function report(patch: Record<string, unknown>): unknown {
  return { ...structuredClone(validReport), ...patch };
}

function request(patch: Record<string, unknown>): unknown {
  return { ...structuredClone(validRequest), ...patch };
}

function withLogs(logs: unknown): unknown {
  return request({ logs });
}

const shareInputs: { name: string; input: unknown }[] = [
  { name: "valid", input: validRequest },
  {
    name: "valid-extra-keys",
    input: { ...validRequest, extra: 1, report: { ...validReport, extra: "x" } },
  },
  { name: "valid-custom-patterns-default", input: { ...validRequest } },
  { name: "valid-custom-pattern", input: { ...validRequest, customPatterns: [customPattern] } },
  { name: "valid-no-logs-included", input: { ...validRequest, report: { ...validReport, includeLogs: false }, logs: [] } },
  { name: "missing-report", input: { logs: validRequest.logs, redactionSummary: validRequest.redactionSummary } },
  { name: "report-null", input: request({ report: null }) },
  { name: "report-not-object", input: request({ report: "x" }) },
  { name: "report-version-wrong", input: request({ report: report({ version: 2 }) }) },
  { name: "report-version-missing", input: request({ report: (() => { const r = structuredClone(validReport) as any; delete r.version; return r; })() }) },
  { name: "title-missing", input: request({ report: (() => { const r = structuredClone(validReport) as any; delete r.title; return r; })() }) },
  { name: "title-number", input: request({ report: report({ title: 5 }) }) },
  { name: "title-empty", input: request({ report: report({ title: "" }) }) },
  { name: "title-whitespace", input: request({ report: report({ title: "   " }) }) },
  { name: "title-201", input: request({ report: report({ title: "x".repeat(201) }) }) },
  { name: "title-200", input: request({ report: report({ title: "x".repeat(200) }) }) },
  { name: "title-trimmed", input: request({ report: report({ title: "  Hello  " }) }) },
  { name: "summary-8001", input: request({ report: report({ summary: "x".repeat(8_001) }) }) },
  { name: "category-invalid", input: request({ report: report({ category: "nope" }) }) },
  { name: "error-message-12001", input: request({ report: report({ errorMessage: "x".repeat(12_001) }) }) },
  { name: "stack-trace-50001", input: request({ report: report({ stackTrace: "x".repeat(50_001) }) }) },
  { name: "steps-not-array", input: request({ report: report({ reproductionSteps: "Step" }) }) },
  { name: "steps-21", input: request({ report: report({ reproductionSteps: Array(21).fill("step") }) }) },
  { name: "steps-item-2001", input: request({ report: report({ reproductionSteps: ["x".repeat(2_001)] }) }) },
  { name: "steps-21-invalid-item", input: request({ report: report({ reproductionSteps: [...Array(21).fill("x".repeat(2_001))] }) }) },
  { name: "steps-item-number", input: request({ report: report({ reproductionSteps: [5] }) }) },
  { name: "environment-empty", input: request({ report: report({ environment: {} }) }) },
  { name: "version-and-title-missing", input: request({ report: (() => { const r = structuredClone(validReport) as any; delete r.version; delete r.title; return r; })() }) },
  { name: "environment-missing-os", input: request({ report: report({ environment: { runtime: "Node", browser: "", appVersion: "", deployment: "", dependencies: "" } }) }) },
  { name: "environment-os-201", input: request({ report: report({ environment: { ...validReport.environment, os: "x".repeat(201) } }) }) },
  { name: "environment-dependencies-1001", input: request({ report: report({ environment: { ...validReport.environment, dependencies: "x".repeat(1_001) } }) }) },
  { name: "notes-12001", input: request({ report: report({ notes: "x".repeat(12_001) }) }) },
  { name: "include-logs-string", input: request({ report: report({ includeLogs: "yes" }) }) },
  { name: "included-ids-21", input: request({ report: report({ includedSectionIds: Array(21).fill("id") }) }) },
  { name: "included-id-101", input: request({ report: report({ includedSectionIds: ["x".repeat(101)] }) }) },
  { name: "created-at-empty", input: request({ report: report({ createdAt: "" }) }) },
  { name: "source-missing", input: request({ report: (() => { const r = structuredClone(validReport) as any; delete r.source; return r; })() }) },
  { name: "source-error-count-negative", input: request({ report: report({ source: { ...validReport.source, errorCount: -1 } }) }) },
  { name: "source-error-count-float", input: request({ report: report({ source: { ...validReport.source, errorCount: 1.5 } }) }) },
  { name: "source-warning-count-huge", input: request({ report: report({ source: { ...validReport.source, warningCount: 1_000_001 } }) }) },
  { name: "logs-missing", input: { report: validReport, redactionSummary: validRequest.redactionSummary } },
  { name: "logs-not-array", input: withLogs("x") },
  { name: "logs-13", input: withLogs(Array(13).fill({ name: "a", content: "b", redactions: 0 })) },
  { name: "logs-13-invalid-item", input: withLogs(Array(13).fill({ name: "a", content: "b", redactions: -1 })) },
  { name: "log-name-121", input: withLogs([{ name: "x".repeat(121), content: "b", redactions: 0 }]) },
  { name: "log-content-250001", input: withLogs([{ name: "a", content: "x".repeat(250_001), redactions: 0 }]) },
  { name: "log-redactions-negative", input: withLogs([{ name: "a", content: "b", redactions: -1 }]) },
  { name: "log-redactions-float", input: withLogs([{ name: "a", content: "b", redactions: 1.5 }]) },
  { name: "redaction-summary-missing", input: { report: validReport, logs: validRequest.logs } },
  { name: "redaction-detected-negative", input: request({ redactionSummary: { ...validRequest.redactionSummary, detected: -1 } }) },
  { name: "redaction-category-key-41", input: request({ redactionSummary: { ...validRequest.redactionSummary, byCategory: { ["k".repeat(41)]: 1 } } }) },
  { name: "redaction-placeholders-101", input: request({ redactionSummary: { ...validRequest.redactionSummary, placeholders: Array(101).fill({ placeholder: "p", count: 1 }) } }) },
  { name: "redaction-placeholder-count-negative", input: request({ redactionSummary: { ...validRequest.redactionSummary, placeholders: [{ placeholder: "p", count: -1 }] } }) },
  { name: "custom-patterns-not-array", input: { ...validRequest, customPatterns: "x" } },
  { name: "custom-patterns-21", input: { ...validRequest, customPatterns: Array(21).fill(customPattern) } },
  { name: "custom-patterns-two-invalid", input: { ...validRequest, customPatterns: [{ ...customPattern, name: "" }, { ...customPattern, flags: "z" }] } },
  { name: "custom-pattern-empty-name", input: { ...validRequest, customPatterns: [{ ...customPattern, name: "  " }] } },
  { name: "custom-pattern-pattern-301", input: { ...validRequest, customPatterns: [{ ...customPattern, pattern: "x".repeat(301) }] } },
  { name: "custom-pattern-bad-flags", input: { ...validRequest, customPatterns: [{ ...customPattern, flags: "x" }] } },
  { name: "custom-pattern-empty-created-at", input: { ...validRequest, customPatterns: [{ ...customPattern, createdAt: "" }] } },
  {
    name: "combined-logs-too-large",
    input: withLogs([
      { name: "a", content: "x".repeat(250_000), redactions: 0 },
      { name: "b", content: "x".repeat(250_000), redactions: 0 },
      { name: "c", content: "x".repeat(1), redactions: 0 },
    ]),
  },
  { name: "include-logs-but-empty", input: withLogs([]) },
  { name: "empty-log-content", input: withLogs([{ name: "a", content: "   ", redactions: 0 }]) },
  {
    name: "multiple-errors",
    input: request({ report: report({ title: "", category: "nope" }), logs: "x" }),
  },
];

const settingsInputs: { name: string; input: unknown }[] = [
  { name: "null", input: null },
  { name: "empty-object", input: {} },
  { name: "valid-defaults", input: DEFAULT_SETTINGS },
  { name: "invalid-theme", input: { theme: "invalid" } },
  { name: "valid-dark", input: { theme: "dark" } },
  { name: "files-clamped-high", input: { files: { maxFileSizeMb: 999, maxTotalSizeMb: 999, maxSections: 999 } } },
  { name: "files-clamped-low", input: { files: { maxFileSizeMb: 0.1, maxTotalSizeMb: 0.5, maxSections: 0 } } },
  { name: "files-rounded", input: { files: { maxFileSizeMb: 2.5, maxTotalSizeMb: 8.5, maxSections: 3.6 } } },
  { name: "redaction-partial", input: { redaction: { emails: false, passwords: "yes" } } },
  { name: "redaction-not-object", input: { redaction: "x" } },
  { name: "files-not-object", input: { files: "x" } },
  { name: "show-line-numbers-wrong", input: { showLineNumbers: "yes" } },
  {
    name: "custom-patterns-filtered",
    input: {
      redaction: {
        customPatterns: [
          customPattern,
          { ...customPattern, id: "" },
          { ...customPattern, name: "  " },
          { ...customPattern, flags: "z" },
        ],
      },
    },
  },
  { name: "custom-patterns-25", input: { redaction: { customPatterns: Array(25).fill(customPattern) } } },
  { name: "theme-number", input: { theme: 5 } },
];

const customPatternInputs: { name: string; input: unknown }[] = [
  { name: "valid", input: customPattern },
  { name: "name-whitespace", input: { ...customPattern, name: "  " } },
  { name: "name-trimmed", input: { ...customPattern, name: "  Name  " } },
  { name: "flags-y", input: { ...customPattern, flags: "y" } },
  { name: "flags-x", input: { ...customPattern, flags: "x" } },
  { name: "pattern-301", input: { ...customPattern, pattern: "x".repeat(301) } },
  { name: "enabled-string", input: { ...customPattern, enabled: "yes" } },
  { name: "created-at-empty", input: { ...customPattern, createdAt: "" } },
];

const reportIds = ["short", "AbCdEfGhIjKlMnOp", "bad id with spaces", "x".repeat(65), ""];
const deleteTokens = ["short", "x".repeat(20), "x".repeat(200), "x".repeat(201), ""];

function buildCorpus() {
  return {
    share: shareInputs.map(({ name, input }) => ({
      name,
      input,
      expected: capture(shareRequestSchema, structuredClone(input)),
    })),
    settings: settingsInputs.map(({ name, input }) => ({
      name,
      input,
      expected: normalizeSettings(structuredClone(input)),
    })),
    customPatterns: customPatternInputs.map(({ name, input }) => ({
      name,
      input,
      expected: capture(customPatternSchema, structuredClone(input)),
    })),
    reportIds: reportIds.map((input) => ({ input, expected: capture(reportIdSchema, input) })),
    deleteTokens: deleteTokens.map((input) => ({ input, expected: capture(deleteTokenSchema, input) })),
  };
}

describe("validation corpus", () => {
  it("matches the recorded TypeScript output", () => {
    const serialized = `${JSON.stringify(buildCorpus(), null, 2)}\n`;
    if (process.env.DEVPROOF_WRITE_FIXTURES === "1") {
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, serialized);
    }
    if (!fs.existsSync(FIXTURE_PATH)) {
      throw new Error(
        `Missing ${FIXTURE_PATH}. Record it with DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/validation-fixtures.test.ts`,
      );
    }
    expect(serialized).toBe(fs.readFileSync(FIXTURE_PATH, "utf8"));
  });
});
