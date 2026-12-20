"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  ClipboardPaste,
  FileText,
  Fingerprint,
  Loader2,
  Lock,
  Plus,
  ScanSearch,
  ShieldCheck,
  Terminal,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { AnalysisWorkbench, type AnalysisTab } from "@/components/workspace/analysis-workbench";
import { LogSectionCard } from "@/components/workspace/log-section-card";
import { UploadDropzone } from "@/components/workspace/upload-dropzone";
import { useDevProof, useToast } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { analyzeLogsWithFallback, preloadWasmAnalysis, wasmAnalysisEnabled } from "@/lib/wasm/analysis";
import { formatBytes, byteSize, cn, pluralize, signatureForSections, truncate } from "@/lib/utils";
import { readLogFile, validateLogFile } from "@/lib/files";
import { createReportDraft } from "@/lib/report";
import { redactSections } from "@/lib/redact";
import { getSampleSections } from "@/lib/sample-log";
import { scanSecrets } from "@/lib/secrets";
import type {
  LogSection,
  RedactionResult,
  SecretScanResult,
} from "@/lib/types";

const EMPTY_SCAN: SecretScanResult = {
  matches: [],
  bySection: {},
  total: 0,
  byCategory: {},
  issues: [],
};

const EMPTY_REDACTION: RedactionResult = {
  sections: [],
  summary: { detected: 0, redacted: 0, kept: 0, byCategory: {}, placeholders: [] },
  sanitizedText: "",
};

export function WorkspaceClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const {
    settings,
    sections,
    draft,
    hydrated,
    saveStatus,
    addSection,
    replaceSections,
    updateSection,
    removeSection,
    clearWorkspace,
    setAnalysis,
    setReport,
    setDecision,
    resetDecisions,
  } = useDevProof();

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const [activeTab, setActiveTab] = useState<AnalysisTab>("findings");
  const [invalidIds, setInvalidIds] = useState<Set<string>>(new Set());
  const [pendingRemove, setPendingRemove] = useState<LogSection | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const bootstrapped = useRef(false);
  const analysisTimer = useRef<number | null>(null);
  const demoRequested = searchParams.get("demo") === "1";

  const analysis = draft.analysis;
  const signature = useMemo(() => signatureForSections(sections), [sections]);
  const stale = Boolean(analysis && analysis.signature !== signature);
  const scan = useMemo(
    () => (analysis && !stale ? scanSecrets(sections, settings.redaction) : EMPTY_SCAN),
    [analysis, stale, sections, settings.redaction],
  );
  const redaction = useMemo(
    () =>
      analysis && !stale
        ? redactSections(sections, scan.matches, draft.decisions)
        : redactSections(sections, EMPTY_SCAN.matches, {}),
    [analysis, stale, sections, scan.matches, draft.decisions],
  );

  const totalBytes = sections.reduce((total, section) => total + section.bytes, 0);
  const contentSections = sections.filter((section) => section.content.trim().length > 0);
  const atSectionLimit = sections.length >= settings.files.maxSections;
  const hasReport = Boolean(draft.report);

  const scrollToAnalysis = useCallback(() => {
    const element = document.getElementById("analysis");
    if (!element) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }, []);

  useEffect(() => {
    return () => {
      if (analysisTimer.current) window.clearTimeout(analysisTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!hydrated || bootstrapped.current) return;
    bootstrapped.current = true;

    if (demoRequested) {
      if (sections.length === 0) {
        replaceSections(getSampleSections());
        toast({
          title: "Sample logs loaded",
          description: "Analyze them to see extraction and redaction in the workspace.",
          variant: "success",
        });
      } else {
        toast({
          title: "Sample not loaded",
          description: "Clear the current workspace first if you want to load the sample logs.",
        });
      }
      router.replace("/workspace");
      return;
    }

    if (sections.length === 0 && !draft.report) {
      addSection({ name: "Pasted log" });
    }
  }, [hydrated, demoRequested, sections.length, draft.report, addSection, replaceSections, router, toast]);

  useEffect(() => {
    if (wasmAnalysisEnabled()) void preloadWasmAnalysis();
  }, []);

  const runAnalysis = useCallback(() => {
    const emptySections = sections.filter((section) => !section.content.trim());
    setInvalidIds(new Set(emptySections.map((section) => section.id)));
    if (contentSections.length === 0) {
      toast({
        title: "Nothing to analyze",
        description: "Paste or upload at least one log section first.",
        variant: "error",
      });
      return;
    }

    if (analysisTimer.current) window.clearTimeout(analysisTimer.current);
    setIsAnalyzing(true);
    analysisTimer.current = window.setTimeout(async () => {
      try {
        const { analysis: result } = await analyzeLogsWithFallback(sections);
        setAnalysis(result);
        setActiveTab("findings");
        toast({
          title: "Analysis complete",
          description: `${pluralize(result.errors.length, "error")}, ${pluralize(
            result.warnings.length,
            "warning",
          )}, ${pluralize(result.frames.length, "stack frame")}.`,
          variant: "success",
        });
        window.setTimeout(scrollToAnalysis, 120);
      } catch {
        toast({
          title: "Analysis failed",
          description: "The logs could not be analyzed. Try a smaller section or re-paste the text.",
          variant: "error",
        });
      } finally {
        setIsAnalyzing(false);
        analysisTimer.current = null;
      }
    }, 180);
  }, [contentSections.length, sections, setAnalysis, scrollToAnalysis, toast]);

  const handleCreateReport = useCallback(async () => {
    if (contentSections.length === 0) {
      toast({
        title: "Add a log first",
        description: "A report needs at least one section with content.",
        variant: "error",
      });
      return;
    }

    if (hasReport) {
      router.push("/report");
      toast({
        title: "Opening your report",
        description: "Use “Rebuild from logs” in the editor to refresh the automatic sections.",
      });
      return;
    }

    let nextAnalysis = analysis;
    if (!nextAnalysis || stale) {
      nextAnalysis = (await analyzeLogsWithFallback(sections)).analysis;
      setAnalysis(nextAnalysis);
    }
    const nextScan = !analysis || stale ? scanSecrets(sections, settings.redaction) : scan;
    const nextRedaction = redactSections(contentSections, nextScan.matches, draft.decisions);
    const report = createReportDraft(nextAnalysis, contentSections, nextRedaction.summary);
    setReport(report);
    router.push("/report");
  }, [
    analysis,
    contentSections,
    draft.decisions,
    hasReport,
    router,
    scan,
    sections,
    setAnalysis,
    setReport,
    settings.redaction,
    stale,
    toast,
  ]);

  const handleReviewSecrets = useCallback(() => {
    setActiveTab("secrets");
    window.setTimeout(scrollToAnalysis, 60);
  }, [scrollToAnalysis]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (isReadingFiles) return;
      const remaining = settings.files.maxSections - sections.length;
      if (remaining <= 0) {
        toast({
          title: "Section limit reached",
          description: `This workspace allows ${settings.files.maxSections} sections. Remove one to upload more.`,
          variant: "error",
        });
        return;
      }

      setIsReadingFiles(true);
      const errors: string[] = [];
      const accepted: { name: string; content: string; bytes: number }[] = [];
      const maxTotalBytes = settings.files.maxTotalSizeMb * 1024 * 1024;
      let total = sections.reduce((sum, section) => sum + section.bytes, 0);

      try {
        for (const file of files.slice(0, remaining)) {
          const validation = validateLogFile(file, settings.files.maxFileSizeMb);
          if (!validation.ok) {
            errors.push(validation.error ?? `${file.name}: invalid file.`);
            continue;
          }
          const read = await readLogFile(file);
          if (!read.ok) {
            errors.push(read.error);
            continue;
          }
          const bytes = byteSize(read.content);
          if (total + bytes > maxTotalBytes) {
            errors.push(`${file.name}: would exceed the ${settings.files.maxTotalSizeMb} MB total limit.`);
            continue;
          }
          accepted.push({ name: read.name, content: read.content, bytes });
          total += bytes;
        }

        if (files.length > remaining) {
          errors.push(`Only ${remaining} more section${remaining === 1 ? "" : "s"} can be added.`);
        }

        for (const file of accepted) {
          addSection({
            name: file.name,
            content: file.content,
            source: "upload",
            fileName: file.name,
          });
        }

        if (accepted.length > 0) {
          const acceptedBytes = accepted.reduce((sum, file) => sum + file.bytes, 0);
          toast({
            title: `Added ${pluralize(accepted.length, "log section")}`,
            description:
              errors.length > 0
                ? errors.join(" ")
                : `${formatBytes(acceptedBytes)} of text ready to analyze.`,
            variant: errors.length > 0 ? "default" : "success",
          });
        } else if (errors.length > 0) {
          toast({ title: "No files added", description: errors.join(" "), variant: "error" });
        }
      } finally {
        setIsReadingFiles(false);
      }
    },
    [addSection, isReadingFiles, sections, settings.files.maxFileSizeMb, settings.files.maxSections, settings.files.maxTotalSizeMb, toast],
  );

  const addEmptySection = useCallback(() => {
    if (atSectionLimit) {
      toast({
        title: "Section limit reached",
        description: `Remove a section before adding another (limit: ${settings.files.maxSections}).`,
        variant: "error",
      });
      return;
    }
    const id = addSection({ name: `Log ${sections.length + 1}` });
    window.setTimeout(() => {
      document.getElementById(`log-content-${id}`)?.focus();
    }, 40);
  }, [addSection, atSectionLimit, sections.length, settings.files.maxSections, toast]);

  const updateSectionAndClearError = useCallback(
    (id: string, patch: Partial<Pick<LogSection, "name" | "content">>) => {
      updateSection(id, patch);
      if (invalidIds.has(id)) {
        setInvalidIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    },
    [invalidIds, updateSection],
  );

  const confirmRemoveSection = useCallback(() => {
    if (!pendingRemove) return;
    removeSection(pendingRemove.id);
    toast({ title: "Log section removed", description: pendingRemove.name });
    setPendingRemove(null);
  }, [pendingRemove, removeSection, toast]);

  const confirmClearWorkspace = useCallback(() => {
    clearWorkspace();
    setInvalidIds(new Set());
    setActiveTab("findings");
    setConfirmClear(false);
    toast({
      title: "Workspace cleared",
      description: "Logs, analysis, redaction decisions, and the local report draft were removed.",
    });
  }, [clearWorkspace, toast]);

  if (!hydrated) {
    return <WorkspaceSkeleton />;
  }

  const primaryError = analysis?.errors.find((error) => error.id === analysis.primaryErrorId) ?? analysis?.errors[0];
  const steps = [
    { number: 1, label: "Logs", complete: contentSections.length > 0 },
    { number: 2, label: "Analyze", complete: Boolean(analysis) && !stale },
    { number: 3, label: "Report", complete: hasReport },
  ];

  return (
    <div className="mx-auto max-w-[1240px] px-5 py-8 lg:py-10">
      <header className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <div className="flex items-center gap-2">
            <p className="mono-label">Workspace</p>
            <span className="size-0.5 rounded-full bg-subtle" aria-hidden />
            <span className="inline-flex items-center gap-1.5 text-[11px] text-subtle" aria-live="polite">
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  saveStatus === "error" ? "bg-danger" : saveStatus === "saving" ? "bg-warning" : "bg-success",
                )}
                aria-hidden
              />
              {saveStatus === "saving"
                ? "Saving locally…"
                : saveStatus === "error"
                  ? "Local save failed"
                  : saveStatus === "saved"
                    ? "Saved locally"
                    : "Local draft"}
            </span>
          </div>
          <h1 className="mt-2 text-3xl font-semibold tracking-[-0.04em] sm:text-[2.4rem] sm:leading-[1.1]">
            Turn this failure into a bug report.
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Paste logs or drop text files. DevProof extracts the error signal, reviews secrets locally, and builds
            a report you can edit before anything leaves the browser.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setConfirmClear(true)}
            disabled={sections.length === 0 && !analysis && !hasReport}
          >
            <Trash2 className="size-3.5" aria-hidden />
            Clear
          </Button>
          <Button size="sm" onClick={runAnalysis} disabled={isAnalyzing || contentSections.length === 0}>
            {isAnalyzing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ScanSearch className="size-3.5" aria-hidden />}
            {isAnalyzing ? "Analyzing…" : "Analyze logs"}
          </Button>
        </div>
      </header>

      <ol className="mt-6 flex items-center gap-2" aria-label="Workspace progress">
        {steps.map((step, index) => (
          <li key={step.label} className="flex flex-1 items-center gap-2">
            <div
              className={cn(
                "flex h-7 items-center gap-2 rounded-full border px-2.5 text-[11px] font-medium transition-colors",
                step.complete
                  ? "border-success/25 bg-success-soft text-success"
                  : index === 0
                    ? "border-accent/25 bg-accent-soft text-accent"
                    : "border-border bg-surface text-subtle",
              )}
              aria-current={index === 0 ? "step" : undefined}
            >
              <span className="grid size-4 place-items-center rounded-full border border-current/20 text-[10px]">
                {step.complete ? <Check className="size-2.5" aria-hidden /> : step.number}
              </span>
              {step.label}
            </div>
            {index < steps.length - 1 ? <span className="h-px flex-1 bg-border" aria-hidden /> : null}
          </li>
        ))}
      </ol>

      <div className="mt-6 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                Log sections
                <span className="rounded-full border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-subtle">
                  {sections.length}/{settings.files.maxSections}
                </span>
              </h2>
              <p className="mt-1 text-[11px] text-subtle">
                {pluralize(contentSections.length, "section")} with content · {formatBytes(totalBytes)} total
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {sections.length === 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => replaceSections(getSampleSections())}
                >
                  Load sample
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" onClick={addEmptySection} disabled={atSectionLimit}>
                <Plus className="size-3.5" aria-hidden />
                Add section
              </Button>
            </div>
          </div>

          {sections.length === 0 ? (
            <div className="panel flex flex-col items-center justify-center px-6 py-12 text-center">
              <div className="grid size-11 place-items-center rounded-xl border border-border bg-surface-2 text-muted">
                <Terminal className="size-5" aria-hidden />
              </div>
              <h3 className="mt-4 text-sm font-semibold text-foreground">Start with a log</h3>
              <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-muted">
                Paste a terminal error or stack trace into a section, or upload a text-based log file. Nothing is
                executed or uploaded.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={addEmptySection}>
                  <ClipboardPaste className="size-3.5" aria-hidden />
                  Paste a log
                </Button>
                <Button size="sm" variant="secondary" onClick={() => replaceSections(getSampleSections())}>
                  Load sample logs
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {sections.map((section, index) => (
                <LogSectionCard
                  key={section.id}
                  section={section}
                  index={index}
                  onUpdate={(patch) => updateSectionAndClearError(section.id, patch)}
                  onRemove={() => setPendingRemove(section)}
                  showLineNumbers={settings.showLineNumbers}
                  invalid={invalidIds.has(section.id)}
                />
              ))}
            </div>
          )}

          <UploadDropzone
            onFiles={handleFiles}
            disabled={atSectionLimit || isReadingFiles}
            maxFileSizeMb={settings.files.maxFileSizeMb}
            maxTotalSizeMb={settings.files.maxTotalSizeMb}
            remainingSections={Math.max(0, settings.files.maxSections - sections.length)}
          />

          {analysis ? (
            <AnalysisWorkbench
              analysis={analysis}
              scan={scan}
              redaction={redaction}
              decisions={draft.decisions}
              sections={sections}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              onDecision={setDecision}
              onResetDecisions={resetDecisions}
              onReanalyze={runAnalysis}
              stale={stale}
            />
          ) : (
            <div className="flex items-start gap-3 rounded-lg border border-dashed border-border bg-surface-2/30 px-4 py-3.5">
              <ScanSearch className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
              <div>
                <p className="text-xs font-medium text-foreground">Nothing analyzed yet</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                  Run the analysis to extract errors, exception types, stack frames, timestamps, warnings, and
                  repeated entries. Secret detection runs alongside it.
                </p>
              </div>
            </div>
          )}
        </div>

        <aside className="space-y-3 lg:sticky lg:top-[72px] lg:self-start">
          <div className="panel overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
              <div className="flex items-center gap-2">
                <ScanSearch className="size-3.5 text-accent" aria-hidden />
                <h2 className="text-xs font-semibold text-foreground">Analysis summary</h2>
              </div>
              {analysis ? (
                <Badge variant={stale ? "warning" : "success"} className="px-1.5 py-0 text-[10px]">
                  {stale ? "Stale" : "Current"}
                </Badge>
              ) : null}
            </div>
            <div className="p-4">
              {isAnalyzing ? (
                <div className="flex flex-col items-center justify-center py-8 text-center" aria-live="polite">
                  <Loader2 className="size-5 animate-spin text-accent" aria-hidden />
                  <p className="mt-3 text-xs font-medium text-foreground">Analyzing logs…</p>
                  <p className="mt-1 text-[11px] text-subtle">Parsing lines, frames, and sensitive values.</p>
                </div>
              ) : analysis ? (
                <div className="space-y-3">
                  {stale ? (
                    <div className="rounded-md border border-warning/25 bg-warning-soft px-2.5 py-2">
                      <p className="flex items-center gap-1.5 text-[11px] font-medium text-warning">
                        <TriangleAlert className="size-3" aria-hidden />
                        Logs changed since this analysis.
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-warning/90">
                        Re-run it before creating a report so findings and secrets match the current text.
                      </p>
                      <Button size="xs" className="mt-2" onClick={runAnalysis}>
                        Re-analyze
                      </Button>
                    </div>
                  ) : null}

                  <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border">
                    {[
                      { label: "Errors", value: analysis.errors.length },
                      { label: "Warnings", value: analysis.warnings.length },
                      { label: "Frames", value: analysis.frames.length },
                      { label: "Secrets", value: stale ? "—" : scan.total },
                    ].map((stat) => (
                      <div key={stat.label} className="bg-surface px-2.5 py-2">
                        <p className="text-[10px] uppercase tracking-[0.07em] text-subtle">{stat.label}</p>
                        <p className="mt-0.5 text-base font-semibold tabular-nums tracking-[-0.02em] text-foreground">
                          {stat.value}
                        </p>
                      </div>
                    ))}
                  </div>

                  {primaryError ? (
                    <div className="rounded-md border border-danger/20 bg-danger-soft/60 px-2.5 py-2">
                      <p className="text-[10px] uppercase tracking-[0.07em] text-danger">Primary error</p>
                      <p className="mt-1 line-clamp-2 font-mono text-[11px] leading-relaxed text-foreground">
                        {truncate(primaryError.message, 120)}
                      </p>
                      <p className="mt-1 text-[10px] text-subtle">
                        {primaryError.sectionName} · line {primaryError.line}
                      </p>
                    </div>
                  ) : (
                    <p className="rounded-md border border-border bg-surface-2/40 px-2.5 py-2 text-[11px] leading-relaxed text-muted">
                      No error-level lines were detected. The report will mark missing fields rather than invent
                      them.
                    </p>
                  )}

                  {!stale && scan.total > 0 ? (
                    <button
                      type="button"
                      onClick={handleReviewSecrets}
                      className="flex w-full items-center justify-between rounded-md border border-border bg-surface-2/40 px-2.5 py-2 text-left transition-colors hover:bg-surface-2"
                    >
                      <span className="flex items-center gap-1.5 text-[11px] text-foreground">
                        <Fingerprint className="size-3 text-accent" aria-hidden />
                        {redaction.summary.redacted} redacted · {redaction.summary.kept} kept
                      </span>
                      <span className="text-[10px] text-accent">Review</span>
                    </button>
                  ) : null}

                  {analysis.truncated ? (
                    <p className="text-[10px] leading-relaxed text-warning">
                      Analysis limits were reached. See the notes in Findings; the original logs are preserved.
                    </p>
                  ) : null}

                  <div className="space-y-1.5 pt-0.5">
                    <Button className="w-full" size="sm" onClick={handleCreateReport} disabled={contentSections.length === 0}>
                      <FileText className="size-3.5" aria-hidden />
                      {hasReport ? "Open report" : "Create report"}
                      <ArrowRight className="ml-auto size-3.5" aria-hidden />
                    </Button>
                    <Button variant="secondary" size="sm" className="w-full" onClick={runAnalysis}>
                      <ScanSearch className="size-3.5" aria-hidden />
                      {stale ? "Re-analyze current logs" : "Run analysis again"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div>
                  <p className="text-[11px] leading-relaxed text-muted">
                    Extract errors, exception types, stack frames, file references, timestamps, warnings, and
                    repeated entries. Sensitive values are detected in the same pass.
                  </p>
                  <ul className="mt-3 space-y-1.5">
                    {["Preserves the original text", "Links findings to section and line", "Never executes uploads"].map(
                      (item) => (
                        <li key={item} className="flex items-start gap-1.5 text-[11px] text-subtle">
                          <Check className="mt-0.5 size-3 shrink-0 text-success" aria-hidden />
                          {item}
                        </li>
                      ),
                    )}
                  </ul>
                </div>
              )}
            </div>
          </div>

          <div className="panel p-4">
            <div className="flex items-center gap-2">
              <Lock className="size-3.5 text-muted" aria-hidden />
              <h2 className="text-xs font-semibold text-foreground">Local by default</h2>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              Logs, analysis, redaction decisions, and drafts stay in this browser. Exports are generated locally.
              Only an explicit publish sends a sanitized copy to the server.
            </p>
            <Link href="/settings#privacy" className="mt-2 inline-flex text-[11px] text-accent hover:underline">
              Read the privacy model
            </Link>
          </div>

          <div className="rounded-lg border border-border bg-surface-2/30 px-3.5 py-3">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="size-3.5 text-success" aria-hidden />
              <p className="text-[11px] font-medium text-foreground">Before you export</p>
            </div>
            <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-subtle">
              <li className="flex items-start gap-1.5">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-subtle" aria-hidden />
                Review every detected secret; restore false positives.
              </li>
              <li className="flex items-start gap-1.5">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-subtle" aria-hidden />
                Fill reproduction steps, expected and actual behavior.
              </li>
              <li className="flex items-start gap-1.5">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-subtle" aria-hidden />
                Choose which redacted sections belong in the report.
              </li>
            </ul>
          </div>
        </aside>
      </div>

      <Dialog
        open={Boolean(pendingRemove)}
        onOpenChange={(open) => {
          if (!open) setPendingRemove(null);
        }}
        title="Remove this log section?"
        description={pendingRemove ? `${pendingRemove.name} · ${pluralize(pendingRemove.content.split(/\r?\n/).length, "line")}` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPendingRemove(null)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={confirmRemoveSection}>
              <Trash2 className="size-3.5" aria-hidden />
              Remove section
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-muted">
          The text in this section will be removed from the local draft. If it is the last section, the analysis
          and generated report will remain until you clear the workspace.
        </p>
      </Dialog>

      <Dialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear the workspace?"
        description="This removes the local logs, analysis, redaction decisions, and report draft."
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmClear(false)}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={confirmClearWorkspace}>
              Clear workspace
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-muted">
          This cannot be undone. Published reports are not deleted by clearing the workspace; use the deletion key
          from the publish step to remove a shared copy.
        </p>
      </Dialog>
    </div>
  );
}

function WorkspaceSkeleton() {
  return (
    <div
      className="mx-auto max-w-[1240px] px-5 py-10"
      role="status"
      aria-busy="true"
      aria-label="Loading workspace"
    >
      <span className="sr-only">Loading workspace…</span>
      <div className="h-3 w-24 animate-pulse rounded bg-surface-2" />
      <div className="mt-4 h-9 w-96 max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-3 h-4 w-[32rem] max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          <div className="panel h-64 animate-pulse" />
          <div className="panel h-40 animate-pulse" />
        </div>
        <div className="panel h-72 animate-pulse" />
      </div>
    </div>
  );
}
