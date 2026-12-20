import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { notFound } from "next/navigation";
import { getReport } from "@/lib/server/db";
import { getReportWithRust, loadRustCore } from "@/lib/server/rust-core";
import type { SharedReportPayload } from "@/lib/types";
import { CATEGORY_LABELS } from "@/lib/constants";

type SharedReportInfo = {
  id: string;
  expiresAt: number;
  payload: SharedReportPayload;
};

export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ delete_token?: string }>;
}) {
  const { id } = await params;
  const { delete_token: deleteToken } = await searchParams;

  let reportInfo: SharedReportInfo | null = null;
  try {
    const rust = loadRustCore();
    const result = rust ? getReportWithRust(rust, id) : getReport(id);
    if (!result) {
      notFound();
    }
    reportInfo = { id, expiresAt: result.expiresAt, payload: result.payload };
  } catch {
    notFound();
  }

  const report = reportInfo.payload;
  const title = report.report.title || "Untitled bug report";
  const categoryKey = report.report.category as keyof typeof CATEGORY_LABELS;
  const category = CATEGORY_LABELS[categoryKey] ?? report.report.category;
  const redactions = report.redactionSummary?.redacted ?? 0;
  const detected = report.redactionSummary?.detected ?? 0;
  const kept = report.redactionSummary?.kept ?? 0;
  const includeLogs = report.report.includeLogs;
  const logs = report.logs ?? [];
  const sectionNames = logs.map((log) => log.name || `Log ${logs.indexOf(log) + 1}`);

  const expired = new Date(reportInfo.expiresAt).getTime() <= Date.now();

  if (expired) {
    return (
      <div className="mx-auto max-w-md px-4 py-12 text-center">
        <div className="grid size-16 place-items-center rounded-xl border border-border bg-surface-2 text-muted mb-6" aria-hidden />
        <h2 className="text-2xl font-semibold text-foreground">
          Report has expired
        </h2>
        <p className="mt-4 text-[11px] leading-relaxed text-muted">
          This shared report is no longer available (30-day TTL). Start a new report.
        </p>
        <Link href="/workspace" className="mt-6 inline-flex text-[10px] text-accent hover:underline">
          Start a new report
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1240px] px-5 py-8 lg:py-10">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="mono-label">Shared report</p>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] sm:text-[1.8rem] sm:leading-[1.1]">
            {title}
          </h1>
          <p className="text-[11px] text-subtle">
            Sanitized report ·{" "}
            {includeLogs ? (
              <span className="font-mono text-[9px] tabular-nums text-foreground">
                logs included
              </span>
            ) : (
              <span className="font-mono text-[9px] tabular-nums text-subtle">
                no logs
              </span>
            )}
            · {category}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sectionNames.map((name, index) => (
            <span key={index} className="text-[9px] text-subtle">
              {name}
            </span>
          ))}
          {includeLogs && sectionNames.length > 0 ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[9px] text-muted">
              {sectionNames.length} section{sectionNames.length !== 1 ? "s" : ""}
            </span>
          ) : null}
        </div>
      </div>

      <section className="panel overflow-hidden">
        <div className="p-4">
          <div className="mb-4">
            <p className="text-[11px] font-medium text-foreground">Summary</p>
            <p className="mt-1 leading-relaxed text-muted">{report.report.summary || "_Not provided._"}</p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 mb-4">
            <div>
              <p className="text-[10px] uppercase tracking-[0.06em] text-subtle">Category</p>
              <p className="mt-1 font-mono text-[11px] text-foreground">{category}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.06em] text-subtle">Errors</p>
              <p className="mt-1 font-mono text-[11px] text-foreground">{report.report.source.errorCount}</p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.06em] text-subtle">Warnings</p>
              <p className="mt-1 font-mono text-[11px] text-foreground">{report.report.source.warningCount}</p>
            </div>
          </div>

          {report.report.errorMessage.trim() && (
            <div className="mb-4 rounded-md border border-border bg-surface-2/50 p-3">
              <p className="text-[10px] font-medium text-foreground">Error message</p>
              <pre className="log-surface mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words p-2 text-[10px] text-muted">
                {report.report.errorMessage}
              </pre>
            </div>
          )}

          {report.report.stackTrace.trim() && (
            <div className="mb-4 rounded-md border border-border bg-surface-2/50 p-3">
              <p className="text-[10px] font-medium text-foreground">Stack trace</p>
              <pre className="log-surface mt-1.5 max-h-52 overflow-auto whitespace-pre-wrap break-words p-2 text-[10px] text-muted">
                {report.report.stackTrace}
              </pre>
            </div>
          )}

          {report.report.reproductionSteps.length > 0 && (
            <div className="mb-4">
              <p className="text-[10px] font-medium text-foreground">Reproduction steps</p>
              <ol className="mt-2 space-y-1.5">
                {report.report.reproductionSteps.map((step: string, index: number) => (
                  <li key={index} className="text-[11px] leading-relaxed">
                    {index + 1}. {step}
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="grid gap-3 mb-4 sm:grid-cols-2">
            <div>
              <p className="text-[10px] font-medium text-foreground">Expected</p>
              <p className="mt-1 leading-relaxed text-muted">{report.report.expectedBehavior || "_Not provided._"}</p>
            </div>
            <div>
              <p className="text-[10px] font-medium text-foreground">Actual</p>
              <p className="mt-1 leading-relaxed text-muted">{report.report.actualBehavior || "_Not provided._"}</p>
            </div>
          </div>

          {Object.values(report.report.environment).some((v) => v.trim().length > 0) && (
            <div className="mb-4">
              <p className="text-[10px] font-medium text-foreground">Environment</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  { key: "os" as const, label: "OS" },
                  { key: "runtime" as const, label: "Runtime" },
                  { key: "browser" as const, label: "Browser" },
                  { key: "appVersion" as const, label: "App version" },
                  { key: "deployment" as const, label: "Deployment" },
                  { key: "dependencies" as const, label: "Dependencies" },
                ].map((field) => (
                  <div key={field.key} className="flex items-start gap-1">
                    <span className="text-[9px] text-subtle">{field.label}:</span>
                    <span
                      className="font-mono text-[10px] text-foreground break-all"
                      title={report.report.environment[field.key]}
                    >
                      {report.report.environment[field.key] || "_Not provided._"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {report.report.notes.trim() && (
            <div className="mb-4">
              <p className="text-[10px] font-medium text-foreground">Notes</p>
              <p className="mt-1 leading-relaxed text-muted">{report.report.notes}</p>
            </div>
          )}

          {includeLogs && logs.length > 0 && (
            <div className="mb-4">
              <p className="text-[10px] font-medium text-foreground">Redacted logs</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {logs.map((log, index) => (
                  <div key={index} className="bg-surface p-3 rounded-md border border-border">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-[10px] font-medium text-foreground">{log.name || `Log ${index + 1}`}</span>
                      <span className="text-[9px] text-muted">
                        {log.redactions} redaction{log.redactions !== 1 ? "s" : ""}
                      </span>
                    </div>
                    <pre className="log-surface mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words p-2 text-[10px] text-muted">
                      {log.content}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-4 rounded-md border border-border bg-surface-2/40 p-3">
            <p className="text-[10px] text-muted">
              {detected} sensitive value{detected === 1 ? "" : "s"} detected; {redactions} redacted{" "}
              {kept > 0 ? `and ${kept} kept as false positives` : "•••"}.
            </p>
            <p className="text-[9px] text-subtle mt-1">
              Automated detection is best-effort. Review before acting on this report.
            </p>
          </div>

          {(report.report.title?.trim().length === 0 ||
            report.report.summary?.trim().length === 0 ||
            report.report.expectedBehavior?.trim().length === 0 ||
            report.report.actualBehavior?.trim().length === 0) && (
            <div className="mt-3 rounded-md border border-warning/20 bg-warning-soft p-3 text-[9px] leading-relaxed text-warning">
              <p className="flex items-start gap-1.5">
                <span className="mt-0.5 size-2.5 shrink-0 rounded-full bg-warning/20 text-warning" aria-hidden />
                <span>Some required information is missing from this report.</span>
              </p>
              <p className="mt-1 text-[9px] text-subtle">
                The export marks missing fields instead of inventing them.
              </p>
            </div>
          )}

          <div className="mt-5 flex flex-col lg:flex-row gap-3 pt-4 border-t border-border">
            <Link
              href="/workspace"
              className="flex-1 flex items-center justify-center rounded-md border border-border bg-surface px-4 py-2.5 text-[11px] font-medium text-foreground hover:bg-surface-2 transition-colors"
            >
              <span className="mr-2">←</span> Edit this report
            </Link>
          </div>
        </div>
      </section>

      <footer className="mt-6 flex flex-col lg:flex-row gap-3 text-[10px] text-subtle">
        <p>Secret detection is best-effort. Always review a report before sharing it.</p>
        <Link
          href={`/r/${id}`}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 text-[10px] text-accent hover:underline"
        >
          Open report in new tab
          <ExternalLink className="size-3" aria-hidden />
        </Link>
        <span>·</span>
        <p>
          Expires{" "}
          {new Date(reportInfo.expiresAt).toLocaleDateString("en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
          })}.
        </p>
      </footer>
    </div>
  );
}
