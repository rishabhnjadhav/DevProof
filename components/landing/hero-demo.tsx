"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CircleAlert,
  FileCode2,
  Fingerprint,
  Play,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { LogView } from "@/components/log-view";
import { analyzeLogs } from "@/lib/analysis";
import { DEFAULT_SETTINGS } from "@/lib/constants";
import { redactSections } from "@/lib/redact";
import { getSampleSections } from "@/lib/sample-log";
import { scanSecrets } from "@/lib/secrets";
import { cn, pluralize, truncate } from "@/lib/utils";

type Tab = "raw" | "findings" | "sanitized";

export function HeroDemo() {
  const sections = useMemo(() => getSampleSections(), []);
  const analysis = useMemo(() => analyzeLogs(sections), [sections]);
  const scan = useMemo(
    () => scanSecrets(sections, DEFAULT_SETTINGS.redaction),
    [sections],
  );
  const redacted = useMemo(
    () => redactSections(sections, scan.matches, {}),
    [sections, scan.matches],
  );
  const [analyzed, setAnalyzed] = useState(false);
  const [tab, setTab] = useState<Tab>("raw");

  const apiSection = sections[0];
  const apiErrors = analysis.errors.filter((error) => error.sectionId === apiSection.id).map((error) => error.line);
  const apiWarnings = analysis.warnings
    .filter((warning) => warning.sectionId === apiSection.id)
    .map((warning) => warning.line);
  const primary = analysis.errors.find((error) => error.id === analysis.primaryErrorId) ?? analysis.errors[0];
  const topSecrets = scan.matches.slice(0, 4);

  const runAnalysis = () => {
    setAnalyzed(true);
    setTab("findings");
  };

  const reset = () => {
    setAnalyzed(false);
    setTab("raw");
  };

  return (
    <div className="relative">
      <div className="absolute -inset-x-6 -top-8 bottom-8 -z-10 rounded-[2rem] bg-accent-soft/40 blur-2xl" aria-hidden />
      <div className="panel overflow-hidden">
        <div className="flex h-10 items-center gap-2 border-b border-border bg-surface-2/60 px-3.5">
          <span className="size-2 rounded-full bg-danger/50" aria-hidden />
          <span className="size-2 rounded-full bg-warning/50" aria-hidden />
          <span className="size-2 rounded-full bg-success/50" aria-hidden />
          <span className="ml-2 font-mono text-[11px] text-subtle">devproof / sample-analysis</span>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em] text-subtle">
            <span className="size-1.5 rounded-full bg-success" aria-hidden />
            local
          </span>
        </div>

        <div className="flex items-center gap-1 border-b border-border px-2.5 pt-2" role="tablist" aria-label="Demo views">
          {(
            [
              { id: "raw", label: "Raw log", count: null },
              { id: "findings", label: "Findings", count: analyzed ? analysis.errors.length : null },
              { id: "sanitized", label: "Sanitized", count: analyzed ? scan.total : null },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              onClick={() => setTab(item.id)}
              className={cn(
                "relative inline-flex items-center gap-1.5 rounded-t-md px-2.5 py-2 text-[11px] font-medium transition-colors",
                tab === item.id
                  ? "bg-surface text-foreground"
                  : "text-subtle hover:bg-surface/60 hover:text-muted",
              )}
            >
              {item.label}
              {item.count !== null ? (
                <span className="rounded-full bg-surface-2 px-1.5 text-[10px] tabular-nums text-muted">{item.count}</span>
              ) : null}
              {tab === item.id ? (
                <span className="absolute inset-x-2 -bottom-px h-px bg-accent" aria-hidden />
              ) : null}
            </button>
          ))}
          <span className="ml-auto pr-1 font-mono text-[10px] uppercase tracking-[0.08em] text-subtle">
            {sections.length} sections · {analysis.totalLines} line{analysis.totalLines === 1 ? "" : "s"}
          </span>
        </div>

        <div className="min-h-[318px] bg-surface p-3">
          {tab === "raw" ? (
            <div>
              <LogView
                content={apiSection.content}
                errorLines={analyzed ? apiErrors : []}
                warningLines={analyzed ? apiWarnings : []}
                maxLines={15}
                className="max-h-[252px] border-0 bg-surface-2/60"
                label="Raw sample log"
              />
              <div className="mt-2 flex items-center justify-between px-1 text-[11px] text-subtle">
                <span>orders-api.log · sample data, not real credentials</span>
                <span className="font-mono">
                  {Math.min(apiSection.content.split(/\r?\n/).length, 15)} of {apiSection.content.split(/\r?\n/).length} lines
                </span>
              </div>
            </div>
          ) : null}

          {tab === "findings" ? (
            analyzed ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: "Errors", value: analysis.errors.length, icon: CircleAlert, tone: "danger" as const },
                    { label: "Warnings", value: analysis.warnings.length, icon: AlertTriangle, tone: "warning" as const },
                    { label: "Frames", value: analysis.frames.length, icon: FileCode2, tone: "neutral" as const },
                  ].map((stat) => (
                    <div key={stat.label} className="rounded-md border border-border bg-surface-2/50 px-2.5 py-2">
                      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.08em] text-subtle">
                        <stat.icon className="size-3" aria-hidden />
                        {stat.label}
                      </div>
                      <p className="mt-0.5 text-lg font-semibold tabular-nums tracking-[-0.03em] text-foreground">
                        {stat.value}
                      </p>
                    </div>
                  ))}
                </div>
                {primary ? (
                  <div className="rounded-md border border-danger/20 bg-danger-soft/60 p-2.5">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.08em] text-danger">
                      <CircleAlert className="size-3" aria-hidden />
                      Primary error · {primary.sectionName} line {primary.line}
                    </div>
                    <p className="mt-1 truncate font-mono text-[11px] text-foreground">{primary.message}</p>
                    <p className="mt-1 font-mono text-[11px] text-subtle">
                      {primary.exceptionType ?? "Error"} · {pluralize(primary.frameCount, "frame")}
                    </p>
                  </div>
                ) : null}
                <div className="rounded-md border border-border bg-surface-2/50 p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.08em] text-subtle">
                      <Fingerprint className="size-3" aria-hidden />
                      Sensitive values
                    </div>
                    <span className="text-[11px] tabular-nums text-muted">{scan.total} found</span>
                  </div>
                  <ul className="mt-1.5 space-y-1">
                    {topSecrets.map((secret) => (
                      <li key={secret.id} className="flex items-center gap-2 text-[11px]">
                        <Check className="size-3 shrink-0 text-success" aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-muted">{secret.patternName}</span>
                        <code className="truncate font-mono text-[11px] text-subtle">{secret.masked}</code>
                      </li>
                    ))}
                  </ul>
                  {scan.total > topSecrets.length ? (
                    <p className="mt-1 text-[11px] text-subtle">+{scan.total - topSecrets.length} more, reviewed individually</p>
                  ) : null}
                </div>
              </div>
            ) : (
              <EmptyDemo onAnalyze={runAnalysis} />
            )
          ) : null}

          {tab === "sanitized" ? (
            analyzed ? (
              <div>
                <div className="mb-2 flex items-center gap-2 rounded-md border border-success/20 bg-success-soft/60 px-2.5 py-1.5 text-[11px] text-success">
                  <ShieldCheck className="size-3.5" aria-hidden />
                  {redacted.summary.redacted} values replaced · original logs stay in the browser
                </div>
                <LogView
                  content={redacted.sections[0]?.content ?? ""}
                  maxLines={14}
                  className="max-h-[246px] border-0 bg-surface-2/60"
                  label="Sanitized sample log"
                />
              </div>
            ) : (
              <EmptyDemo onAnalyze={runAnalysis} />
            )
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface-2/40 px-3 py-2.5">
          {!analyzed ? (
            <button
              type="button"
              onClick={runAnalysis}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[11px] font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
            >
              <Play className="size-3" aria-hidden />
              Analyze sample
            </button>
          ) : (
            <>
              <Link
                href="/workspace?demo=1"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[11px] font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
              >
                Open sample in workspace
                <ArrowRight className="size-3" aria-hidden />
              </Link>
              <button
                type="button"
                onClick={reset}
                className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted transition-colors hover:bg-surface hover:text-foreground"
              >
                <RotateCcw className="size-3" aria-hidden />
                Reset
              </button>
            </>
          )}
          <span className="ml-auto hidden items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-subtle sm:flex">
            <ScanSearch className="size-3" aria-hidden />
            real analysis · no upload
          </span>
        </div>
      </div>
    </div>
  );
}

function EmptyDemo({ onAnalyze }: { onAnalyze: () => void }) {
  return (
    <div className="flex min-h-[280px] flex-col items-center justify-center px-6 text-center">
      <div className="grid size-10 place-items-center rounded-lg border border-border bg-surface-2 text-muted">
        <Sparkles className="size-4" aria-hidden />
      </div>
      <p className="mt-3 text-sm font-medium text-foreground">Run the analysis to see what DevProof finds.</p>
      <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-muted">
        The sample contains a real stack trace, a repeated error, and fake credentials to redact.
      </p>
      <button
        type="button"
        onClick={onAnalyze}
        className="mt-4 inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[11px] font-medium text-foreground transition-colors hover:bg-surface-2"
      >
        <Play className="size-3" aria-hidden />
        Analyze sample
      </button>
    </div>
  );
}
