import { normalizeRepeatedMessage } from "./analysis";
import type {
  AnalysisResult,
  BugCategory,
  ErrorFinding,
  LogSection,
  RedactionSummary,
  ReportDraft,
} from "./types";
import { firstLine, truncate } from "./utils";

interface CategoryEvidence {
  category: BugCategory;
  keywords: string[];
}

const CATEGORY_KEYWORDS: Record<Exclude<BugCategory, "unknown">, string[]> = {
  runtime: [
    "uncaught",
    "unhandled",
    "typeerror",
    "referenceerror",
    "rangeerror",
    "syntaxerror",
    "nullpointerexception",
    "segmentation fault",
    "panic:",
    "stack trace",
    "exception",
    "crashed",
  ],
  build: [
    "build failed",
    "build error",
    "compilation",
    "compiled with",
    "webpack",
    "vite",
    "esbuild",
    "rollup",
    "tsc",
    "tsc error",
    "bundling",
    "transpile",
    "syntax error",
  ],
  dependency: [
    "npm err",
    "eresolve",
    "cannot find module",
    "module not found",
    "peer dependency",
    "package.json",
    "yarn",
    "pnpm",
    "lockfile",
    "unmet dependency",
    "no matching version",
  ],
  database: [
    "postgres",
    "postgresql",
    "mysql",
    "mongodb",
    "prisma",
    "sequelize",
    "typeorm",
    "deadlock",
    "duplicate key",
    "constraint",
    "migration",
    "database",
    "sqlstate",
    "connection pool",
    "relation does not exist",
  ],
  network: [
    "econnrefused",
    "etimedout",
    "enotfound",
    "econnreset",
    "socket",
    "fetch failed",
    "network error",
    "dns",
    "502",
    "503",
    "504",
    "bad gateway",
    "service unavailable",
    "gateway timeout",
    "cors",
    "tls",
    "certificate",
  ],
  authentication: [
    "401",
    "403",
    "unauthorized",
    "forbidden",
    "jwt",
    "oauth",
    "login failed",
    "token expired",
    "invalid token",
    "permission denied",
    "access denied",
    "authentication",
    "authorization",
  ],
  configuration: [
    "environment variable",
    "env var",
    "missing config",
    "not configured",
    "configuration",
    "process.env",
    "invalid config",
    "required option",
    "missing required",
  ],
  testing: [
    "assertionerror",
    "assertion failed",
    "expect(",
    "test failed",
    "failing test",
    "jest",
    "vitest",
    "mocha",
    "pytest",
    "cypress",
    "playwright",
    "spec failed",
  ],
  performance: [
    "timeout",
    "timed out",
    "out of memory",
    "heap",
    "oom",
    "memory limit",
    "slow query",
    "latency",
    "took too long",
    "max listeners",
    "resource exhausted",
  ],
};

/**
 * Selects the most informative error for category inference, titles, and summaries.
 * Prefers errors that have both a stack trace and a specific exception type (they
 * describe the actual failure), then errors with just an exception type, then the
 * first error. Unrelated downstream errors (e.g. a 401 after a TypeError) are not
 * preferred.
 */
function findBestPrimaryError(analysis: AnalysisResult): ErrorFinding {
  return (
    analysis.errors.find((error) => error.stack && error.exceptionType) ??
    analysis.errors.find((error) => error.exceptionType) ??
    analysis.errors[0]
  );
}

export function inferCategory(analysis: AnalysisResult): CategoryEvidence {
  if (analysis.errors.length === 0) return { category: "unknown", keywords: [] };

  // Prefer an error with a stack trace and a specific exception type as the primary
  // for category inference — that describes the actual failure. A generic "error"
  // line without a stack (e.g. "POST /v1/orders failed") is less informative than
  // the exception that caused it. Unrelated downstream errors (e.g. a 401) are
  // treated as supporting context.
  const bestPrimary = findBestPrimaryError(analysis);

  // Extract only actual stack frame lines from the primary error's stack.
  // The full stack may include subsequent unrelated error lines (e.g. a 401
  // that happened after the primary failure), which would contaminate the
  // category signal.
  const primaryFrameLines = (bestPrimary.stack || "")
    .split(/\r?\n/)
    .filter((line: string) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && /^\s*at\s+/.test(trimmed);
    })
    .join(" ")
    .toLowerCase();

  // The primary error, its exception type, message, raw line, and stack frames
  // carry the most weight — they describe the actual failure.
  const primaryCorpus = [
    bestPrimary.exceptionType ?? "",
    bestPrimary.message,
    bestPrimary.raw,
    primaryFrameLines,
  ]
    .join("\n")
    .toLowerCase();

  // Other errors and warnings are supporting context only.
  const otherErrors = analysis.errors.filter((error) => error.id !== bestPrimary.id);
  const secondaryCorpus = [
    ...otherErrors.map((error) => `${error.exceptionType ?? ""} ${error.raw}`),
    ...analysis.warnings.map((warning) => warning.raw),
  ]
    .join("\n")
    .toLowerCase()
    .slice(0, 60_000);

  const scoreCorpus = (corpus: string): Map<BugCategory, { score: number; keywords: string[] }> => {
    const scores = new Map<BugCategory, { score: number; keywords: string[] }>();
    for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS) as [
      Exclude<BugCategory, "unknown">,
      string[],
    ][]) {
      const matched = keywords.filter((keyword) => corpus.includes(keyword));
      if (matched.length === 0) continue;
      const weighted = matched.reduce((total, keyword) => total + (keyword.includes(" ") ? 2 : 1), 0);
      scores.set(category, { score: weighted, keywords: matched });
    }
    return scores;
  };

  const primaryScores = scoreCorpus(primaryCorpus);

  if (primaryScores.size > 0) {
    const [category, data] = [...primaryScores.entries()].sort((a, b) => b[1].score - a[1].score)[0];
    return { category, keywords: data.keywords.slice(0, 4) };
  }

  const secondaryScores = scoreCorpus(secondaryCorpus);
  if (secondaryScores.size > 0) {
    const [category, data] = [...secondaryScores.entries()].sort((a, b) => b[1].score - a[1].score)[0];
    return { category, keywords: data.keywords.slice(0, 4) };
  }

  if (bestPrimary.exceptionType) {
    return { category: "runtime", keywords: [bestPrimary.exceptionType] };
  }
  return { category: "unknown", keywords: [] };
}

export function suggestTitle(analysis: AnalysisResult): string {
  const primary = findBestPrimaryError(analysis);
  if (!primary) {
    const count = analysis.sections.length;
    return count === 1 ? "Bug report from 1 log section" : `Bug report from ${count} log sections`;
  }
  const message = firstLine(primary.message).replace(/^[-–—:|]\s*/, "").trim();
  if (primary.exceptionType && message) {
    return truncate(`${primary.exceptionType}: ${message}`, 180);
  }
  if (message) return truncate(message, 180);
  if (primary.exceptionType) return primary.exceptionType;
  return `Error in ${primary.sectionName} at line ${primary.line}`;
}

export function buildSummary(analysis: AnalysisResult, redaction?: RedactionSummary): string {
  const parts: string[] = [];
  const errorCount = analysis.errors.length;
  const warningCount = analysis.warnings.length;
  const sectionCount = analysis.sections.length;

  if (errorCount === 0) {
    parts.push(
      `No error-level lines were detected across ${sectionCount} log section${sectionCount === 1 ? "" : "s"} (${analysis.totalLines} lines). The report needs manual completion.`,
    );
  } else {
    parts.push(
      `${errorCount} error${errorCount === 1 ? "" : "s"} and ${warningCount} warning${warningCount === 1 ? "" : "s"} were detected across ${sectionCount} log section${sectionCount === 1 ? "" : "s"} (${analysis.totalLines} lines).`,
    );
    const primary = findBestPrimaryError(analysis);
    if (primary) {
      parts.push(
        `The primary error is “${truncate(firstLine(primary.message), 160)}” in “${primary.sectionName}” at line ${primary.line}.`,
      );
      const key = `${primary.exceptionType ?? "error"}::${normalizeRepeatedMessage(primary.message)}`;
      const repeated = analysis.repeated.find((group) => group.key === key);
      if (repeated && repeated.count > 1) {
        parts.push(`The same normalized error appears ${repeated.count} times in the supplied logs.`);
      }
    }
    if (analysis.frames.length > 0) {
      const firstFile = analysis.files.find((file) => file.source === "stack-frame");
      parts.push(
        `${analysis.frames.length} stack frame${analysis.frames.length === 1 ? "" : "s"} were recognized${
          firstFile
            ? `; the first file reference is ${firstFile.path}${firstFile.line ? `:${firstFile.line}` : ""}`
            : ""
        }.`,
      );
    }
  }

  if (redaction && redaction.detected > 0) {
    parts.push(
      `${redaction.redacted} of ${redaction.detected} detected sensitive value${redaction.detected === 1 ? "" : "s"} ${
        redaction.redacted === 1 ? "is" : "are"
      } redacted in this report.`,
    );
    if (redaction.kept > 0) {
      parts.push(`${redaction.kept} detection${redaction.kept === 1 ? " was" : "s were"} kept as false positives.`);
    }
  }

  return parts.join("\n\n");
}

export function createReportDraft(
  analysis: AnalysisResult,
  sections: LogSection[],
  redaction?: RedactionSummary,
): ReportDraft {
  const now = new Date().toISOString();
  const primary = findBestPrimaryError(analysis);
  const category = inferCategory(analysis);

  return {
    version: 1,
    title: suggestTitle(analysis),
    summary: buildSummary(analysis, redaction),
    category: category.category,
    errorMessage: primary?.message ?? "",
    stackTrace: analysis.stackTrace || "",
    reproductionSteps: [],
    expectedBehavior: "",
    actualBehavior: "",
    environment: {
      os: "",
      runtime: "",
      browser: "",
      appVersion: "",
      deployment: "",
      dependencies: "",
    },
    notes: "",
    includeLogs: true,
    includedSectionIds: sections.map((section) => section.id),
    createdAt: now,
    updatedAt: now,
    source: {
      sectionNames: sections.map((section) => section.name),
      analyzedAt: analysis.analyzedAt,
      errorCount: analysis.errors.length,
      warningCount: analysis.warnings.length,
    },
  };
}

export interface ReadinessItem {
  key: string;
  label: string;
  complete: boolean;
  required: boolean;
  detail?: string;
}

export function getReportReadiness(report: ReportDraft, logCount: number): ReadinessItem[] {
  const environmentFilled = Object.values(report.environment).some((value) => value.trim().length > 0);
  const steps = report.reproductionSteps.filter((step) => step.trim().length > 0);
  return [
    {
      key: "title",
      label: "Bug title",
      complete: report.title.trim().length > 0,
      required: true,
      detail: "A short, specific description of the failure.",
    },
    {
      key: "summary",
      label: "Summary",
      complete: report.summary.trim().length > 0,
      required: true,
      detail: "A factual overview generated from the supplied logs.",
    },
    {
      key: "steps",
      label: "Reproduction steps",
      complete: steps.length > 0,
      required: true,
      detail: "At least one step describing how to trigger the issue.",
    },
    {
      key: "expected",
      label: "Expected behavior",
      complete: report.expectedBehavior.trim().length > 0,
      required: true,
      detail: "What should have happened.",
    },
    {
      key: "actual",
      label: "Actual behavior",
      complete: report.actualBehavior.trim().length > 0,
      required: true,
      detail: "What happened instead.",
    },
    {
      key: "errorMessage",
      label: "Error message",
      complete: report.errorMessage.trim().length > 0,
      required: false,
      detail: "Filled automatically when an error line is detected.",
    },
    {
      key: "stackTrace",
      label: "Stack trace",
      complete: report.stackTrace.trim().length > 0,
      required: false,
      detail: "Filled automatically when recognizable stack frames are detected.",
    },
    {
      key: "environment",
      label: "Environment",
      complete: environmentFilled,
      required: false,
      detail: "OS, runtime, app version, or deployment details supplied by you.",
    },
    {
      key: "logs",
      label: "Redacted logs",
      complete: report.includeLogs && logCount > 0,
      required: false,
      detail: "Log sections included in the export and any published report.",
    },
    {
      key: "notes",
      label: "Additional notes",
      complete: report.notes.trim().length > 0,
      required: false,
      detail: "Anything else a maintainer should know.",
    },
  ];
}

export function countMissingRequired(items: ReadinessItem[]): number {
  return items.filter((item) => item.required && !item.complete).length;
}

export function missingEnvironmentFields(report: ReportDraft): string[] {
  const labels: Record<keyof ReportDraft["environment"], string> = {
    os: "Operating system",
    runtime: "Runtime / language version",
    browser: "Browser",
    appVersion: "App version / commit",
    deployment: "Deployment target",
    dependencies: "Relevant dependencies",
  };
  return (Object.keys(report.environment) as (keyof ReportDraft["environment"])[]).filter(
    (key) => !report.environment[key].trim(),
  ).map((key) => labels[key]);
}

export function environmentSummary(report: ReportDraft): string {
  const entries = Object.entries(report.environment).filter(([, value]) => value.trim().length > 0);
  if (entries.length === 0) return "Not provided";
  return entries.map(([key, value]) => `${key}: ${value.trim()}`).join(" · ");
}

export function categoryEvidenceLabel(analysis: AnalysisResult): string {
  const evidence = inferCategory(analysis);
  if (evidence.keywords.length === 0) return "No category keywords detected";
  return `Suggested from: ${evidence.keywords.join(", ")}`;
}
