/**
 * Records the Phase 5 report corpus from the TypeScript implementation.
 *
 * Inputs are the 58 cases in analysis-corpus.json (sections + recorded
 * AnalysisResult). Outputs are every report helper's result, so the Rust port
 * is compared without duplicating the large analysis fixture.
 *
 * To re-record after an intentional change:
 *   DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/report-fixtures.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { AnalysisResult, LogSection, RedactionSummary, ReportDraft } from "@/lib/types";
import { normalizeLoneSurrogates } from "./fixture-utils";
import {
  buildSummary,
  categoryEvidenceLabel,
  countMissingRequired,
  createReportDraft,
  environmentSummary,
  getReportReadiness,
  inferCategory,
  missingEnvironmentFields,
  suggestTitle,
} from "@/lib/report";

const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const ANALYSIS_PATH = fileURLToPath(new URL("../rust/fixtures/analysis-corpus.json", import.meta.url));
const FIXTURE_PATH = fileURLToPath(new URL("../rust/fixtures/report-corpus.json", import.meta.url));

const REDACTION: RedactionSummary = {
  detected: 3,
  redacted: 2,
  kept: 1,
  byCategory: { token: 2 },
  placeholders: [{ placeholder: "[REDACTED:JWT]", count: 2 }],
};

interface AnalysisCase {
  name: string;
  sections: LogSection[];
  result: AnalysisResult;
}

function edited(draft: ReportDraft): ReportDraft {
  return {
    ...draft,
    title: "",
    summary: "",
    errorMessage: "",
    stackTrace: "",
    reproductionSteps: ["step one", "  ", "step two"],
    expectedBehavior: "it should work",
    actualBehavior: "",
    environment: { ...draft.environment, os: " Linux ", runtime: "Node 26" },
    notes: "note",
    includeLogs: false,
  };
}

function record(entry: AnalysisCase) {
  const draft = createReportDraft(entry.result, entry.sections, REDACTION);
  draft.createdAt = FIXED_NOW;
  draft.updatedAt = FIXED_NOW;
  const readiness = getReportReadiness(draft, 1);
  const editedDraft = edited(draft);
  const editedReadiness = getReportReadiness(editedDraft, 0);
  return {
    name: entry.name,
    category: inferCategory(entry.result),
    title: suggestTitle(entry.result),
    summary: buildSummary(entry.result),
    summaryWithRedaction: buildSummary(entry.result, REDACTION),
    categoryEvidenceLabel: categoryEvidenceLabel(entry.result),
    draft,
    readiness,
    missingRequired: countMissingRequired(readiness),
    missingEnvironmentFields: missingEnvironmentFields(draft),
    environmentSummary: environmentSummary(draft),
    editedReadiness,
    editedMissingRequired: countMissingRequired(editedReadiness),
    editedEnvironmentSummary: environmentSummary(editedDraft),
    editedMissingEnvironmentFields: missingEnvironmentFields(editedDraft),
  };
}

describe("report corpus", () => {
  it("matches the recorded TypeScript output", () => {
    const analysisCases: AnalysisCase[] = JSON.parse(fs.readFileSync(ANALYSIS_PATH, "utf8"));
    const serialized = `${JSON.stringify(normalizeLoneSurrogates(analysisCases.map(record)), null, 2)}\n`;
    if (process.env.DEVPROOF_WRITE_FIXTURES === "1") {
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, serialized);
    }
    if (!fs.existsSync(FIXTURE_PATH)) {
      throw new Error(
        `Missing ${FIXTURE_PATH}. Record it with DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/report-fixtures.test.ts`,
      );
    }
    expect(serialized).toBe(fs.readFileSync(FIXTURE_PATH, "utf8"));
  });
});
