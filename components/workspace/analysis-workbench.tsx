"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Braces,
  Check,
  ChevronDown,
  CircleAlert,
  Copy,
  Eye,
  EyeOff,
  FileWarning,
  Fingerprint,
  Frame,
  KeyRound,
  Layers,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  Timer,
} from "lucide-react";
import { LogView } from "@/components/log-view";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import { SECRET_CATEGORY_LABELS } from "@/lib/constants";
import type {
  AnalysisResult,
  LogSection,
  RedactionDecision,
  RedactionResult,
  SecretScanResult,
} from "@/lib/types";
import { cn, formatDateTime, pluralize, truncate } from "@/lib/utils";

export type AnalysisTab = "findings" | "secrets" | "sanitized";

export function AnalysisWorkbench({
  analysis,
  scan,
  redaction,
  decisions,
  sections,
  activeTab,
  onTabChange,
  onDecision,
  onResetDecisions,
  onReanalyze,
  stale,
}: {
  analysis: AnalysisResult;
  scan: SecretScanResult;
  redaction: RedactionResult;
  decisions: Record<string, RedactionDecision>;
  sections: LogSection[];
  activeTab: AnalysisTab;
  onTabChange: (tab: AnalysisTab) => void;
  onDecision: (matchId: string, decision: RedactionDecision) => void;
  onResetDecisions: () => void;
  onReanalyze: () => void;
  stale: boolean;
}) {
  const [peek, setPeek] = useState<{ sectionId: string; line: number } | null>(null);
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  const sectionNames = useMemo(
    () => new Map(analysis.sections.map((section) => [section.sectionId, section.name])),
    [analysis.sections],
  );
  const redactedCount = Object.entries(decisions).filter(([, value]) => value !== "keep").length;

  const tabs = [
    { id: "findings" as const, label: "Findings", count: analysis.errors.length + analysis.warnings.length },
    { id: "secrets" as const, label: "Secrets", count: scan.total },
    { id: "sanitized" as const, label: "Sanitized logs", count: redaction.summary.redacted },
  ];

  const visibleSecrets = scan.matches.filter(
    (match) => categoryFilter === "all" || match.category === categoryFilter,
  );
  const categories = Object.entries(scan.byCategory).sort((a, b) => b[1] - a[1]);

  return (
    <div className="panel overflow-hidden" id="analysis">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ScanSearch className="size-4 text-accent" aria-hidden />
            <h2 className="text-sm font-semibold text-foreground">Analysis</h2>
            {stale ? <Badge variant="warning">Logs changed</Badge> : <Badge variant="success">Current</Badge>}
          </div>
          <p className="mt-0.5 text-[11px] text-subtle">
            Analyzed {formatDateTime(analysis.analyzedAt)} · {analysis.totalLines.toLocaleString("en-US")} lines ·{" "}
            {analysis.sections.length} section{analysis.sections.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {stale ? (
            <Button size="sm" onClick={onReanalyze}>
              Re-analyze
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={onReanalyze}>
              <RotateCcw className="size-3.5" aria-hidden />
              Re-run
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-2.5 pt-2" role="tablist" aria-label="Analysis views">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`analysis-panel-${tab.id}`}
            id={`analysis-tab-${tab.id}`}
            onClick={() => onTabChange(tab.id)}
            className={cn(
              "relative inline-flex shrink-0 items-center gap-1.5 rounded-t-md px-3 py-2 text-[11px] font-medium transition-colors",
              activeTab === tab.id ? "bg-surface text-foreground" : "text-subtle hover:bg-surface-2/60 hover:text-muted",
            )}
          >
            {tab.label}
            <span className="rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] tabular-nums text-muted">{tab.count}</span>
            {activeTab === tab.id ? <span className="absolute inset-x-2 -bottom-px h-px bg-accent" aria-hidden /> : null}
          </button>
        ))}
      </div>

      <div className="bg-surface p-4" id={`analysis-panel-${activeTab}`} role="tabpanel" aria-labelledby={`analysis-tab-${activeTab}`}>
        {activeTab === "findings" ? (
          <FindingsTab analysis={analysis} onPeek={setPeek} sectionNames={sectionNames} />
        ) : null}

        {activeTab === "secrets" ? (
          <div>
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface-2/40 px-3 py-2">
              <Fingerprint className="size-3.5 text-accent" aria-hidden />
              <p className="text-[11px] text-foreground">
                <strong className="font-semibold">{scan.total}</strong> detected ·{" "}
                <span className="text-success">{redaction.summary.redacted} redacted</span> ·{" "}
                <span className="text-warning">{redaction.summary.kept} kept</span>
              </p>
              <div className="ml-auto flex items-center gap-1.5">
                <Link href="/settings#redaction" className="text-[11px] text-accent hover:underline">
                  Manage patterns
                </Link>
                <Button size="xs" variant="ghost" onClick={onResetDecisions} disabled={Object.keys(decisions).length === 0}>
                  Reset decisions
                </Button>
              </div>
            </div>

            {scan.issues.length > 0 ? (
              <div className="mt-2 rounded-md border border-warning/25 bg-warning-soft px-3 py-2">
                {scan.issues.map((issue) => (
                  <p key={issue} className="text-[11px] leading-relaxed text-warning">
                    {issue}
                  </p>
                ))}
              </div>
            ) : null}

            {scan.total === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <div className="grid size-10 place-items-center rounded-lg border border-border bg-surface-2 text-muted">
                  <ShieldCheck className="size-4" aria-hidden />
                </div>
                <p className="mt-3 text-sm font-medium text-foreground">No sensitive values detected</p>
                <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-muted">
                  Detection is pattern-based and not perfect. Review the sanitized logs and add a custom pattern if
                  your project uses a credential format DevProof does not recognize.
                </p>
              </div>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setCategoryFilter("all")}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                      categoryFilter === "all"
                        ? "border-accent/30 bg-accent-soft text-accent"
                        : "border-border text-muted hover:bg-surface-2",
                    )}
                  >
                    All {scan.total}
                  </button>
                  {categories.map(([category, count]) => (
                    <button
                      key={category}
                      type="button"
                      onClick={() => setCategoryFilter(category)}
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                        categoryFilter === category
                          ? "border-accent/30 bg-accent-soft text-accent"
                          : "border-border text-muted hover:bg-surface-2",
                      )}
                    >
                      {SECRET_CATEGORY_LABELS[category as keyof typeof SECRET_CATEGORY_LABELS] ?? category} {count}
                    </button>
                  ))}
                </div>

                <ul className="mt-2.5 max-h-[560px] divide-y divide-border overflow-y-auto rounded-md border border-border">
                  {visibleSecrets.map((secret) => {
                    const isKept = decisions[secret.id] === "keep";
                    const isRevealed = revealed.has(secret.id);
                    return (
                      <li key={secret.id} className="bg-surface px-3 py-2.5">
                        <div className="flex flex-wrap items-start gap-2">
                          <span
                            className={cn(
                              "mt-1.5 size-1.5 shrink-0 rounded-full",
                              secret.severity === "high" ? "bg-danger" : secret.severity === "medium" ? "bg-warning" : "bg-subtle",
                            )}
                            aria-hidden
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-[11px] font-medium text-foreground">{secret.patternName}</p>
                              <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                {SECRET_CATEGORY_LABELS[secret.category]}
                              </Badge>
                              {secret.custom ? <Badge variant="accent" className="px-1.5 py-0 text-[10px]">custom</Badge> : null}
                              {isKept ? <Badge variant="warning" className="px-1.5 py-0 text-[10px]">kept</Badge> : null}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-subtle">
                              <span>{sectionNames.get(secret.sectionId) ?? "Log"}</span>
                              <span>·</span>
                              <button
                                type="button"
                                className="hover:text-foreground hover:underline"
                                onClick={() => setPeek({ sectionId: secret.sectionId, line: secret.line })}
                              >
                                line {secret.line}
                              </button>
                              <span>·</span>
                              <code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-[10px] text-muted">
                                {isRevealed ? secret.value : secret.masked}
                              </code>
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealed((current) => {
                                    const next = new Set(current);
                                    if (next.has(secret.id)) next.delete(secret.id);
                                    else next.add(secret.id);
                                    return next;
                                  })
                                }
                                className="inline-flex items-center gap-1 text-[10px] text-subtle hover:text-foreground"
                                aria-label={isRevealed ? "Hide value" : "Reveal value locally"}
                              >
                                {isRevealed ? <EyeOff className="size-3" aria-hidden /> : <Eye className="size-3" aria-hidden />}
                                {isRevealed ? "hide" : "reveal"}
                              </button>
                            </div>
                            <p className="mt-1 font-mono text-[10px] text-subtle">
                              replaced with <span className="text-accent">{secret.placeholder}</span>
                            </p>
                          </div>
                          <div
                            className="inline-flex shrink-0 rounded-md border border-border bg-surface-2/60 p-0.5"
                            role="group"
                            aria-label={`Redaction decision for ${secret.patternName}`}
                          >
                            <button
                              type="button"
                              aria-pressed={!isKept}
                              onClick={() => onDecision(secret.id, "redact")}
                              className={cn(
                                "rounded px-2 py-1 text-[10px] font-medium transition-colors",
                                !isKept ? "bg-surface text-foreground shadow-sm" : "text-subtle hover:text-muted",
                              )}
                            >
                              Redact
                            </button>
                            <button
                              type="button"
                              aria-pressed={isKept}
                              onClick={() => onDecision(secret.id, "keep")}
                              className={cn(
                                "rounded px-2 py-1 text-[10px] font-medium transition-colors",
                                isKept ? "bg-warning-soft text-warning shadow-sm" : "text-subtle hover:text-muted",
                              )}
                            >
                              Keep
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-2 text-[11px] leading-relaxed text-subtle">
                  “Keep” marks a false positive. Kept values still appear in the log preview and exports. Published
                  reports are independently re-scanned and may redact them anyway.
                </p>
              </>
            )}
          </div>
        ) : null}

        {activeTab === "sanitized" ? (
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 text-[11px] text-muted">
                <ShieldCheck className="size-3.5 text-success" aria-hidden />
                {redaction.summary.redacted} values replaced across {redaction.sections.length} section
                {redaction.sections.length === 1 ? "" : "s"}
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                <CopyButton
                  value={redaction.sanitizedText}
                  label="Copy sanitized logs"
                  size="xs"
                  variant="secondary"
                  toastTitle="Sanitized logs copied"
                />
              </div>
            </div>
            <div className="mt-2.5 space-y-2.5">
              {redaction.sections.map((section) => (
                <div key={section.sectionId} className="overflow-hidden rounded-md border border-border">
                  <div className="flex items-center gap-2 border-b border-border bg-surface-2/50 px-2.5 py-1.5">
                    <p className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted">{section.name}</p>
                    <span className="text-[10px] text-subtle">{pluralize(section.redactions, "redaction")}</span>
                  </div>
                  <LogView
                    content={section.content}
                    maxLines={120}
                    showLineNumbers={false}
                    className="max-h-[300px] rounded-none border-0"
                    label={`Sanitized ${section.name}`}
                  />
                </div>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-subtle">
              Exports include this sanitized text. Report fields are re-scanned separately when you export or
              publish.
            </p>
          </div>
        ) : null}
      </div>

      <SourcePeekDialog
        peek={peek}
        sections={sections}
        onClose={() => setPeek(null)}
      />
    </div>
  );
}

function FindingsTab({
  analysis,
  onPeek,
  sectionNames,
}: {
  analysis: AnalysisResult;
  onPeek: (peek: { sectionId: string; line: number }) => void;
  sectionNames: Map<string, string>;
}) {
  const [showAllFrames, setShowAllFrames] = useState(false);
  const frames = showAllFrames ? analysis.frames : analysis.frames.slice(0, 24);
  const repeated = analysis.repeated.slice(0, 20);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "Errors", value: analysis.errors.length, icon: CircleAlert, tone: "text-danger" },
          { label: "Warnings", value: analysis.warnings.length, icon: AlertTriangle, tone: "text-warning" },
          { label: "Stack frames", value: analysis.frames.length, icon: Frame, tone: "text-muted" },
          { label: "Repeated", value: analysis.repeated.length, icon: Layers, tone: "text-muted" },
        ].map((stat) => (
          <div key={stat.label} className="rounded-md border border-border bg-surface-2/40 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.08em] text-subtle">
              <stat.icon className={cn("size-3", stat.tone)} aria-hidden />
              {stat.label}
            </div>
            <p className="mt-0.5 text-lg font-semibold tabular-nums tracking-[-0.03em] text-foreground">{stat.value}</p>
          </div>
        ))}
      </div>

      {analysis.notes.length > 0 ? (
        <ul className="space-y-1 rounded-md border border-border bg-surface-2/30 px-3 py-2">
          {analysis.notes.map((note) => (
            <li key={note} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-subtle">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-subtle" aria-hidden />
              {note}
            </li>
          ))}
        </ul>
      ) : null}

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="text-[11px] font-semibold text-foreground">Errors</h3>
          <span className="text-[11px] text-subtle">{pluralize(analysis.errors.length, "finding")}</span>
        </div>
        {analysis.errors.length === 0 ? (
          <div className="rounded-md border border-border bg-surface-2/40 px-3 py-5 text-center">
            <p className="text-[11px] text-muted">No error-level lines were detected.</p>
            <p className="mt-1 text-[11px] text-subtle">
              The report will mark the error message and stack trace as not detected rather than inventing them.
            </p>
          </div>
        ) : (
          <div className="max-h-[60vh] space-y-1.5 overflow-y-auto pr-0.5 sm:max-h-[520px]">
            {analysis.errors.map((error, index) => (
              <details
                key={error.id}
                className="group rounded-md border border-border bg-surface"
                open={index === 0}
              >
                <summary className="flex cursor-pointer list-none items-start gap-2.5 px-3 py-2 [&::-webkit-details-marker]:hidden">
                  <Badge variant={error.level === "fatal" ? "danger" : "danger"} className="mt-0.5 shrink-0 px-1.5 py-0 text-[10px]">
                    {error.level === "fatal" ? "FATAL" : "ERROR"}
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-[11px] text-foreground">{error.message}</p>
                    <p className="mt-0.5 text-[10px] text-subtle">
                      {error.sectionName} · line {error.line}
                      {error.exceptionType ? ` · ${error.exceptionType}` : ""}
                      {error.frameCount > 0 ? ` · ${pluralize(error.frameCount, "frame")}` : ""}
                    </p>
                  </div>
                  <ChevronDown className="mt-1 size-3.5 shrink-0 text-subtle transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <div className="space-y-2 border-t border-border p-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button size="xs" variant="secondary" onClick={() => onPeek({ sectionId: error.sectionId, line: error.line })}>
                      View source line
                    </Button>
                    {error.timestamp ? (
                      <Badge variant="outline" mono className="px-1.5 py-0 text-[10px]">
                        {error.timestamp}
                      </Badge>
                    ) : null}
                  </div>
                  <div>
                    <p className="mono-label mb-1">Raw line</p>
                    <pre className="log-surface max-h-32 overflow-auto whitespace-pre-wrap break-words p-2 text-[11px] text-muted">
                      {error.raw}
                    </pre>
                  </div>
                  {error.stack ? (
                    <div>
                      <p className="mono-label mb-1">Stack trace</p>
                      <pre className="log-surface max-h-52 overflow-auto whitespace-pre-wrap break-words p-2 text-[11px] text-muted">
                        {error.stack}
                      </pre>
                    </div>
                  ) : null}
                </div>
              </details>
            ))}
          </div>
        )}
      </div>

      {analysis.warnings.length > 0 ? (
        <div>
          <h3 className="mb-1.5 text-[11px] font-semibold text-foreground">Warnings</h3>
          <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {analysis.warnings.map((warning) => (
              <li key={warning.id} className="flex items-start gap-2 bg-surface px-3 py-2">
                <AlertTriangle className="mt-0.5 size-3 shrink-0 text-warning" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-mono text-[11px] text-muted">{warning.message}</p>
                  <p className="mt-0.5 text-[10px] text-subtle">
                    {warning.sectionName} · line {warning.line}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onPeek({ sectionId: warning.sectionId, line: warning.line })}
                  className="text-[10px] text-accent hover:underline"
                >
                  view
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {repeated.length > 0 ? (
        <div>
          <h3 className="mb-1.5 text-[11px] font-semibold text-foreground">Repeated errors</h3>
          <ul className="space-y-1.5">
            {repeated.map((group) => (
              <li key={group.key} className="rounded-md border border-border bg-surface px-3 py-2">
                <div className="flex items-start gap-2">
                  <Badge variant="warning" className="shrink-0 px-1.5 py-0 text-[10px]">
                    {group.count}×
                  </Badge>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-[11px] text-muted">{group.message}</p>
                    <p className="mt-0.5 text-[10px] text-subtle">
                      {group.occurrences
                        .slice(0, 4)
                        .map((occurrence) => `${sectionNames.get(occurrence.sectionId) ?? "Log"}:${occurrence.line}`)
                        .join(" · ")}
                      {group.occurrences.length > 4 ? ` · +${group.occurrences.length - 4} more` : ""}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {analysis.frames.length > 0 ? (
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="text-[11px] font-semibold text-foreground">Stack frames</h3>
            <span className="text-[10px] text-subtle">
              showing {frames.length} of {analysis.frames.length}
            </span>
          </div>
          <div className="max-h-[40vh] overflow-auto rounded-md border border-border sm:max-h-72">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-surface-2 text-subtle">
                <tr>
                  <th className="px-2.5 py-1.5 font-medium">Function</th>
                  <th className="px-2.5 py-1.5 font-medium">File</th>
                  <th className="px-2.5 py-1.5 font-medium">Line</th>
                  <th className="px-2.5 py-1.5 font-medium">
                    <span className="sr-only">View</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {frames.map((frame) => (
                  <tr key={frame.id}>
                    <td className="max-w-[220px] truncate px-2.5 py-1.5 font-mono text-muted" title={frame.functionName}>
                      {frame.functionName ?? <span className="text-subtle">—</span>}
                    </td>
                    <td className="max-w-[260px] truncate px-2.5 py-1.5 font-mono text-subtle" title={frame.file}>
                      {frame.file ?? <span>—</span>}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5 font-mono tabular-nums text-muted">
                      {frame.lineNumber ?? "—"}
                      {frame.column ? `:${frame.column}` : ""}
                    </td>
                    <td className="px-2.5 py-1.5 text-right">
                      <button
                        type="button"
                        className="text-[10px] text-accent hover:underline"
                        onClick={() => onPeek({ sectionId: frame.sectionId, line: frame.line })}
                      >
                        view
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {analysis.frames.length > 24 ? (
            <button
              type="button"
              onClick={() => setShowAllFrames((value) => !value)}
              className="mt-1.5 text-[11px] text-accent hover:underline"
            >
              {showAllFrames ? "Show fewer frames" : "Show all frames"}
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-2">
        {analysis.files.length > 0 ? (
          <details className="rounded-md border border-border bg-surface px-3 py-2">
            <summary className="cursor-pointer list-none text-[11px] font-medium text-foreground [&::-webkit-details-marker]:hidden">
              File references <span className="text-subtle">({analysis.files.length})</span>
            </summary>
            <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto">
              {analysis.files.slice(0, 40).map((file) => (
                <li key={`${file.path}:${file.line ?? ""}:${file.column ?? ""}`} className="font-mono text-[10px] text-muted">
                  {file.path}
                  {file.line ? `:${file.line}` : ""}
                  {file.column ? `:${file.column}` : ""}{" "}
                  <span className="text-subtle">×{file.occurrences}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {analysis.timestamps.length > 0 ? (
          <details className="rounded-md border border-border bg-surface px-3 py-2">
            <summary className="cursor-pointer list-none text-[11px] font-medium text-foreground [&::-webkit-details-marker]:hidden">
              Timestamps <span className="text-subtle">({analysis.timestamps.length})</span>
            </summary>
            <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto">
              {analysis.timestamps.slice(0, 30).map((timestamp) => (
                <li key={timestamp.id} className="font-mono text-[10px] text-muted">
                  {timestamp.value} <span className="text-subtle">· line {timestamp.line}</span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {analysis.related.length > 0 ? (
          <details className="rounded-md border border-border bg-surface px-3 py-2 sm:col-span-2">
            <summary className="cursor-pointer list-none text-[11px] font-medium text-foreground [&::-webkit-details-marker]:hidden">
              Related log context <span className="text-subtle">({analysis.related.length})</span>
            </summary>
            <ul className="mt-2 max-h-52 space-y-1 overflow-y-auto">
              {analysis.related.slice(0, 40).map((entry) => (
                <li key={`${entry.sectionId}:${entry.line}`} className="flex items-start gap-2 text-[10px]">
                  <span className="shrink-0 font-mono text-subtle">
                    {sectionNames.get(entry.sectionId) ?? "Log"}:{entry.line}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-muted">{entry.text}</span>
                  <button
                    type="button"
                    className="shrink-0 text-accent hover:underline"
                    onClick={() => onPeek({ sectionId: entry.sectionId, line: entry.line })}
                  >
                    view
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
    </div>
  );
}

function SourcePeekDialog({
  peek,
  sections,
  onClose,
}: {
  peek: { sectionId: string; line: number } | null;
  sections: LogSection[];
  onClose: () => void;
}) {
  const section = peek ? sections.find((item) => item.id === peek.sectionId) : null;
  const lines = section ? section.content.split(/\r?\n/) : [];
  const start = peek ? Math.max(1, peek.line - 5) : 1;
  const end = peek ? Math.min(lines.length, peek.line + 5) : 0;

  return (
    <Dialog
      open={Boolean(peek && section)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Source context"
      description={section && peek ? `${section.name} · line ${peek.line}` : undefined}
      size="lg"
    >
      {section && peek ? (
        <div className="log-surface overflow-auto p-0 text-[11px]">
          {lines.slice(start - 1, end).map((line, index) => {
            const lineNumber = start + index;
            const isTarget = lineNumber === peek.line;
            return (
              <div
                key={lineNumber}
                className={cn(
                  "flex min-h-[1.7em] items-start gap-3 border-l-2 border-transparent px-2",
                  isTarget && "border-l-accent bg-accent-soft/60",
                )}
              >
                <span className="w-8 shrink-0 select-none pt-px text-right font-mono text-[10px] tabular-nums text-subtle">
                  {lineNumber}
                </span>
                <span className={cn("min-w-0 whitespace-pre-wrap break-words font-mono", isTarget ? "text-foreground" : "text-muted")}>
                  {line || " "}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </Dialog>
  );
}
