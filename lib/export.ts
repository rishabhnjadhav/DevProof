import { CATEGORY_LABELS, SECRET_CATEGORY_LABELS } from "./constants";
import { getReportReadiness } from "./report";
import { redactText } from "./redact";
import { scanSecrets } from "./secrets";
import type {
  AnalysisResult,
  LogSection,
  RedactionPreferences,
  RedactionSummary,
  ReportDraft,
  SanitizedSection,
  SecretCategory,
} from "./types";
import {
  byteSize,
  escapeHtml,
  formatDateTime,
  slugify,
} from "./utils";

export interface ExportInput {
  report: ReportDraft;
  sections: SanitizedSection[];
  redactionSummary: RedactionSummary;
  analysis?: AnalysisResult | null;
  generatedAt?: string;
}

export interface SanitizedReportFields {
  report: ReportDraft;
  redactions: number;
  byField: Record<string, number>;
  placeholders: Record<string, number>;
}

const ENVIRONMENT_FIELDS: { key: keyof ReportDraft["environment"]; label: string }[] = [
  { key: "os", label: "Operating system" },
  { key: "runtime", label: "Runtime / language version" },
  { key: "browser", label: "Browser" },
  { key: "appVersion", label: "App version / commit" },
  { key: "deployment", label: "Deployment target" },
  { key: "dependencies", label: "Relevant dependencies" },
];

function fieldSection(id: string, name: string, content: string): LogSection {
  return {
    id,
    name,
    source: "paste",
    content,
    createdAt: new Date().toISOString(),
    bytes: byteSize(content),
  };
}

/**
 * Re-scans every report text field, including user edits, before export or sharing.
 * Kept false positives in the log view are still treated as secrets here: a report
 * field is a free-text surface where a value can leak without its surrounding context.
 */
export function sanitizeReportFields(
  report: ReportDraft,
  preferences: RedactionPreferences,
): SanitizedReportFields {
  const fields: { key: string; label: string; value: string }[] = [
    { key: "title", label: "Bug title", value: report.title },
    { key: "summary", label: "Summary", value: report.summary },
    { key: "errorMessage", label: "Error message", value: report.errorMessage },
    { key: "stackTrace", label: "Stack trace", value: report.stackTrace },
    { key: "expectedBehavior", label: "Expected behavior", value: report.expectedBehavior },
    { key: "actualBehavior", label: "Actual behavior", value: report.actualBehavior },
    { key: "notes", label: "Additional notes", value: report.notes },
    ...report.reproductionSteps.map((step, index) => ({
      key: `step-${index}`,
      label: `Reproduction step ${index + 1}`,
      value: step,
    })),
    ...ENVIRONMENT_FIELDS.map((field) => ({
      key: `env-${field.key}`,
      label: field.label,
      value: report.environment[field.key],
    })),
  ];

  const sections = fields.map((field) => fieldSection(field.key, field.label, field.value));
  const scan = scanSecrets(sections, preferences);
  const byField: Record<string, number> = {};
  const placeholders: Record<string, number> = {};
  let redactions = 0;

  const redactField = (key: string, value: string): string => {
    const matches = scan.matches.filter((match) => match.sectionId === key);
    const result = redactText(value, matches, {});
    if (result.redactions > 0) byField[key] = result.redactions;
    redactions += result.redactions;
    for (const [placeholder, count] of result.placeholders) {
      placeholders[placeholder] = (placeholders[placeholder] ?? 0) + count;
    }
    return result.content;
  };

  const environment = { ...report.environment };
  for (const field of ENVIRONMENT_FIELDS) {
    environment[field.key] = redactField(`env-${field.key}`, report.environment[field.key]);
  }

  return {
    report: {
      ...report,
      title: redactField("title", report.title),
      summary: redactField("summary", report.summary),
      errorMessage: redactField("errorMessage", report.errorMessage),
      stackTrace: redactField("stackTrace", report.stackTrace),
      reproductionSteps: report.reproductionSteps.map((step, index) => redactField(`step-${index}`, step)),
      expectedBehavior: redactField("expectedBehavior", report.expectedBehavior),
      actualBehavior: redactField("actualBehavior", report.actualBehavior),
      environment,
      notes: redactField("notes", report.notes),
    },
    redactions,
    byField,
    placeholders,
  };
}

export function includedLogs(report: ReportDraft, sections: SanitizedSection[]): SanitizedSection[] {
  if (!report.includeLogs) return [];
  return sections.filter(
    (section) => report.includedSectionIds.includes(section.sectionId) && section.content.trim().length > 0,
  );
}

function missingInformation(report: ReportDraft, logCount: number): { label: string; required: boolean }[] {
  return getReportReadiness(report, logCount)
    .filter((item) => !item.complete)
    .map((item) => ({ label: item.label, required: item.required }));
}

function redactionLines(summary: RedactionSummary, fieldRedactions: number): string[] {
  const lines: string[] = [];
  lines.push(
    `${summary.detected} sensitive value${summary.detected === 1 ? "" : "s"} detected in logs; ${summary.redacted} redacted and ${summary.kept} kept as reviewed false positives.`,
  );
  if (fieldRedactions > 0) {
    lines.push(`${fieldRedactions} additional sensitive value${fieldRedactions === 1 ? "" : "s"} redacted from report fields.`);
  }
  const categories = Object.entries(summary.byCategory);
  if (categories.length > 0) {
    lines.push(
      `Categories: ${categories
        .map(([category, count]) => `${SECRET_CATEGORY_LABELS[category as SecretCategory] ?? category} (${count})`)
        .join(", ")}.`,
    );
  }
  if (summary.placeholders.length > 0) {
    lines.push(
      `Placeholders: ${summary.placeholders
        .map((entry) => `${entry.placeholder} ×${entry.count}`)
        .join(", ")}.`,
    );
  }
  lines.push("Automated detection is best-effort. Review the report before sharing it.");
  return lines;
}

function fenceFor(content: string): string {
  const runs = content.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  return "`".repeat(Math.max(3, longest + 1));
}

function markdownText(value: string): string {
  return value.replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function markdownInline(value: string): string {
  return markdownText(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function buildMarkdown(input: ExportInput, preferences: RedactionPreferences): string {
  const sanitized = sanitizeReportFields(input.report, preferences);
  const report = sanitized.report;
  const logs = includedLogs(report, input.sections);
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const missing = missingInformation(report, logs.length);
  const fieldRedactions = sanitized.redactions;

  const lines: string[] = [];
  lines.push(`# ${markdownInline(report.title) || "Untitled bug report"}`);
  lines.push("");
  lines.push(
    `_Generated with DevProof on ${formatDateTime(generatedAt)} · ${CATEGORY_LABELS[report.category]}_`,
  );
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(markdownText(report.summary) || "_Not provided._");
  lines.push("");
  lines.push("## Report details");
  lines.push("");
  lines.push("| Field | Value |");
  lines.push("| --- | --- |");
  lines.push(`| Category | ${markdownInline(CATEGORY_LABELS[report.category])} |`);
  lines.push(`| Source | ${markdownInline(report.source.sectionNames.join(", ")) || "Not provided"} |`);
  lines.push(`| Analyzed | ${markdownInline(formatDateTime(report.source.analyzedAt))} |`);
  lines.push(`| Detected errors | ${report.source.errorCount} |`);
  lines.push(`| Detected warnings | ${report.source.warningCount} |`);
  lines.push("");
  lines.push("## Error message");
  lines.push("");
  if (report.errorMessage.trim()) {
    const fence = fenceFor(report.errorMessage);
    lines.push(`${fence}text`);
    lines.push(report.errorMessage);
    lines.push(fence);
  } else {
    lines.push("_No error message was detected in the supplied logs._");
  }
  lines.push("");
  lines.push("## Stack trace");
  lines.push("");
  if (report.stackTrace.trim()) {
    const fence = fenceFor(report.stackTrace);
    lines.push(`${fence}text`);
    lines.push(report.stackTrace);
    lines.push(fence);
  } else {
    lines.push("_No recognizable stack trace was detected in the supplied logs._");
  }
  lines.push("");
  lines.push("## Reproduction steps");
  lines.push("");
  const steps = report.reproductionSteps.filter((step) => step.trim());
  if (steps.length > 0) {
    steps.forEach((step, index) => lines.push(`${index + 1}. ${markdownText(step.trim())}`));
  } else {
    lines.push("_Not provided._");
  }
  lines.push("");
  lines.push("## Expected behavior");
  lines.push("");
  lines.push(markdownText(report.expectedBehavior.trim()) || "_Not provided._");
  lines.push("");
  lines.push("## Actual behavior");
  lines.push("");
  lines.push(markdownText(report.actualBehavior.trim()) || "_Not provided._");
  lines.push("");
  lines.push("## Environment");
  lines.push("");
  lines.push("| Field | Value |");
  lines.push("| --- | --- |");
  for (const field of ENVIRONMENT_FIELDS) {
    lines.push(`| ${field.label} | ${markdownInline(report.environment[field.key]) || "_Not provided._"} |`);
  }
  lines.push("");
  lines.push("## Relevant logs (redacted)");
  lines.push("");
  if (!report.includeLogs) {
    lines.push("_Logs were excluded from this report by the author._");
  } else if (logs.length === 0) {
    lines.push("_No log sections were selected for this report._");
  } else {
    for (const log of logs) {
      lines.push(`### ${markdownInline(log.name)}`);
      lines.push("");
      lines.push(`_${log.redactions} redaction${log.redactions === 1 ? "" : "s"} in this section._`);
      lines.push("");
      const fence = fenceFor(log.content);
      lines.push(`${fence}text`);
      lines.push(log.content);
      lines.push(fence);
      lines.push("");
    }
  }
  lines.push("## Redaction summary");
  lines.push("");
  for (const line of redactionLines(input.redactionSummary, fieldRedactions)) {
    lines.push(`- ${line}`);
  }
  lines.push("");
  lines.push("## Additional notes");
  lines.push("");
  lines.push(markdownText(report.notes.trim()) || "_Not provided._");
  lines.push("");
  if (missing.length > 0) {
    lines.push("## Missing information");
    lines.push("");
    for (const item of missing) {
      lines.push(`- ${item.label}${item.required ? " (required)" : " (optional)"}`);
    }
    lines.push("");
  }
  lines.push("---");
  lines.push("");
  lines.push("_Prepared with DevProof. Detection is not perfect; review redactions before sharing._");
  lines.push("");

  return lines.join("\n");
}

export function buildJson(input: ExportInput, preferences: RedactionPreferences): string {
  const sanitized = sanitizeReportFields(input.report, preferences);
  const report = sanitized.report;
  const logs = includedLogs(report, input.sections);
  const missing = missingInformation(report, logs.length);
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  const payload = {
    schema: "devproof.report.v1",
    generator: "DevProof",
    exportedAt: generatedAt,
    report: {
      title: report.title,
      summary: report.summary,
      category: report.category,
      categoryLabel: CATEGORY_LABELS[report.category],
      errorMessage: report.errorMessage,
      stackTrace: report.stackTrace,
      reproductionSteps: report.reproductionSteps.filter((step) => step.trim()),
      expectedBehavior: report.expectedBehavior,
      actualBehavior: report.actualBehavior,
      environment: report.environment,
      notes: report.notes,
      source: report.source,
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
    },
    logs: report.includeLogs
      ? logs.map((log) => ({ name: log.name, content: log.content, redactions: log.redactions }))
      : [],
    logsIncluded: report.includeLogs,
    redaction: {
      logs: input.redactionSummary,
      reportFields: sanitized.redactions,
      note: "Automated detection is best-effort. Review before sharing.",
    },
    analysis: input.analysis
      ? {
          analyzedAt: input.analysis.analyzedAt,
          totalLines: input.analysis.totalLines,
          errorCount: input.analysis.errors.length,
          warningCount: input.analysis.warnings.length,
          frameCount: input.analysis.frames.length,
          repeatedErrorCount: input.analysis.repeated.length,
          truncated: input.analysis.truncated,
        }
      : null,
    missingInformation: missing,
  };

  return JSON.stringify(payload, null, 2);
}

function htmlValue(value: string, fallback = "Not provided"): string {
  if (!value.trim()) return `<span class="missing">${escapeHtml(fallback)}</span>`;
  return escapeHtml(value);
}

function htmlPre(value: string, fallback: string): string {
  if (!value.trim()) return `<p class="missing">${escapeHtml(fallback)}</p>`;
  return `<pre>${escapeHtml(value)}</pre>`;
}

function htmlList(items: string[]): string {
  return `<ol>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ol>`;
}

export function buildStandaloneHtml(input: ExportInput, preferences: RedactionPreferences): string {
  const sanitized = sanitizeReportFields(input.report, preferences);
  const report = sanitized.report;
  const logs = includedLogs(report, input.sections);
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const missing = missingInformation(report, logs.length);
  const steps = report.reproductionSteps.filter((step) => step.trim());

  const metaBadges = [
    CATEGORY_LABELS[report.category],
    `${report.source.errorCount} error${report.source.errorCount === 1 ? "" : "s"}`,
    `${report.source.warningCount} warning${report.source.warningCount === 1 ? "" : "s"}`,
    `${logs.length} log section${logs.length === 1 ? "" : "s"}`,
  ];

  const environmentRows = ENVIRONMENT_FIELDS.map(
    (field) =>
      `<tr><th scope="row">${escapeHtml(field.label)}</th><td>${htmlValue(report.environment[field.key])}</td></tr>`,
  ).join("");

  const logSections =
    !report.includeLogs
      ? `<p class="missing">Logs were excluded from this report by the author.</p>`
      : logs.length === 0
        ? `<p class="missing">No log sections were selected for this report.</p>`
        : logs
            .map(
              (log) => `
        <div class="log-block">
          <div class="log-head">
            <h3>${escapeHtml(log.name)}</h3>
            <span>${log.redactions} redaction${log.redactions === 1 ? "" : "s"}</span>
          </div>
          <pre>${escapeHtml(log.content)}</pre>
        </div>`,
            )
            .join("");

  const placeholderRows =
    input.redactionSummary.placeholders.length > 0
      ? `<table class="redactions"><thead><tr><th scope="col">Placeholder</th><th scope="col">Count</th></tr></thead><tbody>${input.redactionSummary.placeholders
          .map(
            (entry) =>
              `<tr><td><code>${escapeHtml(entry.placeholder)}</code></td><td>${entry.count}</td></tr>`,
          )
          .join("")}</tbody></table>`
      : "";

  const missingSection =
    missing.length > 0
      ? `<section><h2>Missing information</h2><ul class="missing-list">${missing
          .map(
            (item) =>
              `<li>${escapeHtml(item.label)} <span>${item.required ? "required" : "optional"}</span></li>`,
          )
          .join("")}</ul></section>`
      : "";

  const redactionText = [
    `${input.redactionSummary.detected} sensitive value${
      input.redactionSummary.detected === 1 ? "" : "s"
    } detected in logs; ${input.redactionSummary.redacted} redacted and ${input.redactionSummary.kept} kept as reviewed false positives.`,
    sanitized.redactions > 0
      ? `${sanitized.redactions} additional sensitive value${
          sanitized.redactions === 1 ? "" : "s"
        } redacted from report fields.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<meta name="generator" content="DevProof" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;" />
<title>${escapeHtml(report.title || "Bug report")} · DevProof</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f6f7; --sheet:#ffffff; --ink:#18181b; --muted:#66666f; --border:#e4e4e7; --soft:#f5f5f6; --accent:#2458e6; --warn:#9a5b08; --warn-bg:#fdf6e7; }
  * { box-sizing: border-box; }
  body { margin:0; padding:40px 20px; background:var(--bg); color:var(--ink); font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size:15px; line-height:1.65; -webkit-font-smoothing:antialiased; }
  .sheet { max-width: 880px; margin: 0 auto; background:var(--sheet); border:1px solid var(--border); border-radius:14px; box-shadow: 0 24px 64px -32px rgb(16 16 20 / .25), 0 2px 6px rgb(16 16 20 / .04); overflow:hidden; }
  .head { padding:36px 40px 28px; border-bottom:1px solid var(--border); background:linear-gradient(180deg, rgb(36 88 230 / .035), transparent 80%); }
  .brand { display:flex; align-items:center; gap:10px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); }
  .mark { width:22px; height:22px; border:1px solid var(--border); border-radius:6px; display:grid; place-items:center; color:var(--accent); font-size:12px; }
  h1 { margin:18px 0 12px; font-size:clamp(26px, 4vw, 36px); line-height:1.2; letter-spacing:-.03em; font-weight:650; }
  .meta { display:flex; flex-wrap:wrap; gap:8px; margin-top:14px; }
  .badge { display:inline-flex; align-items:center; border:1px solid var(--border); background:var(--soft); border-radius:999px; padding:3px 9px; font-size:11px; color:var(--muted); }
  .body { padding:8px 40px 40px; }
  section { padding-top:30px; }
  h2 { margin:0 0 14px; padding-bottom:9px; border-bottom:1px solid var(--border); font-size:11px; line-height:1; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); font-weight:600; }
  h3 { margin:0; font-size:14px; letter-spacing:-.01em; }
  p { margin:0 0 12px; }
  .text { white-space:pre-wrap; overflow-wrap:anywhere; }
  .muted { color:var(--muted); }
  .missing { color:var(--warn); font-style:italic; }
  pre { margin:0; padding:14px 16px; overflow:auto; background:var(--soft); border:1px solid var(--border); border-radius:8px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:12px; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; }
  ol, ul { margin:0; padding-left:22px; }
  li { margin:5px 0; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { padding:9px 10px; border-bottom:1px solid var(--border); text-align:left; vertical-align:top; }
  th[scope="row"] { width:34%; color:var(--muted); font-weight:500; }
  .log-block { margin-bottom:18px; }
  .log-head { display:flex; align-items:baseline; justify-content:space-between; gap:12px; margin-bottom:8px; }
  .log-head span { color:var(--muted); font-size:11px; }
  .redactions { margin-top:12px; }
  .redactions code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11px; background:var(--soft); border:1px solid var(--border); border-radius:4px; padding:1px 4px; }
  .note { padding:14px 16px; background:var(--warn-bg); border:1px solid rgb(154 91 8 / .2); border-radius:8px; color:var(--muted); font-size:13px; }
  .missing-list li span { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.06em; margin-left:4px; }
  .foot { padding:20px 40px 30px; border-top:1px solid var(--border); color:var(--muted); font-size:12px; display:flex; justify-content:space-between; gap:16px; flex-wrap:wrap; }
  .foot strong { color:var(--ink); font-weight:600; }
  @media (max-width: 640px) { body{padding:0} .sheet{border-radius:0;border-left:0;border-right:0} .head,.body,.foot{padding-left:20px;padding-right:20px} }
  @media (prefers-color-scheme: dark) { :root { --bg:#08090a; --sheet:#0e0f11; --ink:#f3f3f4; --muted:#a0a0aa; --border:#232428; --soft:#141518; --accent:#7b9cff; --warn:#e9b458; --warn-bg:#1a1710; } .head{background:linear-gradient(180deg, rgb(123 156 255 / .05), transparent 80%)} }
  @media print { body{background:#fff;padding:0} .sheet{box-shadow:none;border:0;border-radius:0} .head{background:none} pre{white-space:pre-wrap} }
</style>
</head>
<body>
<main class="sheet">
  <header class="head">
    <div class="brand"><span class="mark">✓</span> DevProof · Bug report</div>
    <h1>${escapeHtml(report.title || "Untitled bug report")}</h1>
    <div class="meta">
      ${metaBadges.map((badge) => `<span class="badge">${escapeHtml(badge)}</span>`).join("")}
      <span class="badge">Generated ${escapeHtml(formatDateTime(generatedAt))}</span>
    </div>
  </header>
  <div class="body">
    <section>
      <h2>Summary</h2>
      <div class="text">${htmlValue(report.summary, "Not provided.")}</div>
    </section>
    <section>
      <h2>Error message</h2>
      ${htmlPre(report.errorMessage, "No error message was detected in the supplied logs.")}
    </section>
    <section>
      <h2>Stack trace</h2>
      ${htmlPre(report.stackTrace, "No recognizable stack trace was detected in the supplied logs.")}
    </section>
    <section>
      <h2>Reproduction steps</h2>
      ${steps.length > 0 ? htmlList(steps) : `<p class="missing">Not provided.</p>`}
    </section>
    <section>
      <h2>Expected behavior</h2>
      <div class="text">${htmlValue(report.expectedBehavior, "Not provided.")}</div>
    </section>
    <section>
      <h2>Actual behavior</h2>
      <div class="text">${htmlValue(report.actualBehavior, "Not provided.")}</div>
    </section>
    <section>
      <h2>Environment</h2>
      <table><tbody>${environmentRows}</tbody></table>
    </section>
    <section>
      <h2>Relevant logs (redacted)</h2>
      ${logSections}
    </section>
    <section>
      <h2>Redaction summary</h2>
      <p class="muted">${escapeHtml(redactionText)}</p>
      ${placeholderRows}
      <p class="note" style="margin-top:14px">Automated detection is best-effort. Review this report before sharing it.</p>
    </section>
    <section>
      <h2>Additional notes</h2>
      <div class="text">${htmlValue(report.notes, "Not provided.")}</div>
    </section>
    ${missingSection}
  </div>
  <footer class="foot">
    <span>Prepared with <strong>DevProof</strong> · local-first bug reports</span>
    <span>${escapeHtml(report.source.sectionNames.join(" · ") || "No source sections")}</span>
  </footer>
</main>
</body>
</html>`;
}

export type ExportFormat = "markdown" | "json" | "html";

export const EXPORT_FORMATS: { id: ExportFormat; label: string; extension: string; mimeType: string; description: string }[] = [
  {
    id: "markdown",
    label: "Markdown",
    extension: "md",
    mimeType: "text/markdown",
    description: "Paste into GitHub, Jira, Linear, or a PR description.",
  },
  {
    id: "json",
    label: "JSON",
    extension: "json",
    mimeType: "application/json",
    description: "Structured data for your own tooling or archives.",
  },
  {
    id: "html",
    label: "Standalone HTML",
    extension: "html",
    mimeType: "text/html",
    description: "A self-contained, readable report that needs no DevProof.",
  },
];

export function buildExport(
  format: ExportFormat,
  input: ExportInput,
  preferences: RedactionPreferences,
): { filename: string; content: string; mimeType: string } {
  const formatMeta = EXPORT_FORMATS.find((entry) => entry.id === format);
  if (!formatMeta) throw new Error("Unsupported export format.");
  const content =
    format === "markdown"
      ? buildMarkdown(input, preferences)
      : format === "json"
        ? buildJson(input, preferences)
        : buildStandaloneHtml(input, preferences);
  return {
    filename: `${slugify(input.report.title)}.${formatMeta.extension}`,
    content,
    mimeType: formatMeta.mimeType,
  };
}
