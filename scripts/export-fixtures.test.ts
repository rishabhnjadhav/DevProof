/**
 * Records the Phase 5 export corpus from the TypeScript implementation.
 *
 * Inputs are built from the analysis corpus with a real secret scan and
 * redaction, plus handcrafted edge cases. Outputs are the exact Markdown, JSON
 * and standalone HTML strings.
 *
 * To re-record after an intentional change:
 *   DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/export-fixtures.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/constants";
import {
  buildJson,
  buildMarkdown,
  buildStandaloneHtml,
  type ExportInput,
} from "@/lib/export";
import { redactSections } from "@/lib/redact";
import { createReportDraft } from "@/lib/report";
import { scanSecrets } from "@/lib/secrets";
import type { AnalysisResult, LogSection } from "@/lib/types";
import { normalizeLoneSurrogates } from "./fixture-utils";

const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const ANALYSIS_PATH = fileURLToPath(new URL("../rust/fixtures/analysis-corpus.json", import.meta.url));
const FIXTURE_PATH = fileURLToPath(new URL("../rust/fixtures/export-corpus.json", import.meta.url));

interface AnalysisCase {
  name: string;
  sections: LogSection[];
  result: AnalysisResult;
}

const SELECTED = [
  "empty-input",
  "sample-both",
  "python-traceback",
  "node-stack",
  "unicode",
  "crlf",
  "repeated-errors",
  "long-stack",
  "malformed-lines",
  "caps-related",
];

const analysisCases: AnalysisCase[] = JSON.parse(fs.readFileSync(ANALYSIS_PATH, "utf8"));
const byName = new Map(analysisCases.map((entry) => [entry.name, entry]));

function inputFor(name: string): ExportInput {
  const entry = byName.get(name);
  if (!entry) throw new Error(`missing analysis case ${name}`);
  const scan = scanSecrets(entry.sections, DEFAULT_SETTINGS.redaction);
  const decisions = Object.fromEntries(
    scan.matches
      .filter((_, index) => index % 5 === 0)
      .map((match) => [match.id, "keep" as const]),
  );
  const redaction = redactSections(entry.sections, scan.matches, decisions);
  const report = createReportDraft(entry.result, entry.sections, redaction.summary);
  report.createdAt = FIXED_NOW;
  report.updatedAt = FIXED_NOW;
  return {
    report,
    sections: redaction.sections,
    redactionSummary: redaction.summary,
    analysis: entry.result,
    generatedAt: FIXED_NOW,
  };
}

function clone(input: ExportInput): ExportInput {
  return structuredClone(input);
}

const entries: ExportInput[] = SELECTED.map((name) => inputFor(name));

{
  const injection = clone(inputFor("sample-both"));
  injection.report.title = `<script>alert("title")</script> & more`;
  injection.report.summary = `<img src=x onerror="alert(1)"> summary`;
  injection.report.errorMessage = "```\n<b>error</b> & ```";
  injection.report.notes = "</pre><script>alert(2)</script>\r\nsecond line";
  injection.report.expectedBehavior = "expected <b>bold</b>";
  injection.report.environment.os = "<Linux>";
  injection.sections = injection.sections.map((section) => ({
    ...section,
    name: `<log & "${section.name}">`,
    content: `${section.content}\n</pre><script>alert(3)</script>`,
  }));
  entries.push(injection);
}

{
  const empty = clone(inputFor("empty-input"));
  empty.report.title = "";
  empty.report.summary = "";
  empty.report.errorMessage = "";
  empty.report.stackTrace = "";
  empty.report.expectedBehavior = "";
  empty.report.actualBehavior = "";
  empty.report.notes = "";
  empty.report.reproductionSteps = [];
  empty.report.includeLogs = false;
  empty.sections = [];
  empty.redactionSummary = {
    detected: 0,
    redacted: 0,
    kept: 0,
    byCategory: {},
    placeholders: [],
  };
  empty.analysis = undefined;
  entries.push(empty);
}

{
  const fences = clone(inputFor("sample-api"));
  fences.report.errorMessage = "```js\nconst x = 1;\n```";
  fences.report.stackTrace = "````\nnested fence\n````";
  fences.sections = fences.sections.map((section) => ({
    ...section,
    content: `${section.content}\n\`\`\`inner\`\`\`\n\`\`\`\`outer\`\`\`\` `,
  }));
  entries.push(fences);
}

{
  const unicode = clone(inputFor("unicode"));
  unicode.report.title = "Café 🔥 naïve";
  unicode.report.summary = "line one\nline two\r\nline three";
  unicode.report.notes = "notes\r\nwith\ttabs and 漢字";
  unicode.report.reproductionSteps = ["étape un", "  ", "خطوة"];
  unicode.report.includeLogs = true;
  entries.push(unicode);
}

{
  const noAnalysis = clone(inputFor("sample-worker"));
  noAnalysis.analysis = undefined;
  entries.push(noAnalysis);
}

function buildCorpus() {
  return entries.map((input, index) => ({
    name: `case-${index}`,
    input,
    outputs: {
      markdown: buildMarkdown(input, DEFAULT_SETTINGS.redaction),
      json: buildJson(input, DEFAULT_SETTINGS.redaction),
      html: buildStandaloneHtml(input, DEFAULT_SETTINGS.redaction),
    },
  }));
}

describe("export corpus", () => {
  it("matches the recorded TypeScript output", () => {
    const serialized = `${JSON.stringify(normalizeLoneSurrogates(buildCorpus()), null, 2)}\n`;
    if (process.env.DEVPROOF_WRITE_FIXTURES === "1") {
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, serialized);
    }
    if (!fs.existsSync(FIXTURE_PATH)) {
      throw new Error(
        `Missing ${FIXTURE_PATH}. Record it with DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/export-fixtures.test.ts`,
      );
    }
    expect(serialized).toBe(fs.readFileSync(FIXTURE_PATH, "utf8"));
  });
});
