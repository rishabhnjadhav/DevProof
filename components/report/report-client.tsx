"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  Plus,
  RotateCcw,
  ScanSearch,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { LogView } from "@/components/log-view";
import { ExportPanel } from "@/components/report/export-panel";
import { ReadinessPanel } from "@/components/report/readiness-panel";
import { RedactionPanel } from "@/components/report/redaction-panel";
import { SharePanel } from "@/components/report/share-panel";
import { useDevProof, useToast } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Checkbox, Field, Input, Select, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { analyzeLogsWithFallback, preloadWasmAnalysis, wasmAnalysisEnabled } from "@/lib/wasm/analysis";
import { CATEGORY_DESCRIPTIONS, CATEGORY_LABELS } from "@/lib/constants";
import { BUG_CATEGORIES } from "@/lib/types";
import { sanitizeReportFields, type ExportInput } from "@/lib/export";
import {
  countMissingRequired,
  createReportDraft,
  getReportReadiness,
} from "@/lib/report";
import { redactSections } from "@/lib/redact";
import { scanSecrets } from "@/lib/secrets";
import type { EnvironmentDetails, ReportDraft } from "@/lib/types";
import { cn, pluralize, signatureForSections } from "@/lib/utils";

const MAX_STEPS = 20;

export function ReportClient() {
  const {
    draft,
    sections,
    settings,
    hydrated,
    saveStatus,
    setAnalysis,
    setReport,
    updateReport,
  } = useDevProof();
  const { toast } = useToast();
  const [confirmRebuild, setConfirmRebuild] = useState(false);

  const report = draft.report;
  const analysis = draft.analysis;
  const decisions = draft.decisions;

  const contentSections = useMemo(() => sections.filter((section) => section.content.trim()), [sections]);
  const signature = useMemo(() => signatureForSections(sections), [sections]);
  const stale = Boolean(analysis && analysis.signature !== signature);

  const scan = useMemo(() => scanSecrets(sections, settings.redaction), [sections, settings.redaction]);
  const redaction = useMemo(
    () => redactSections(sections, scan.matches, decisions),
    [sections, scan.matches, decisions],
  );
  const fieldScan = useMemo(
    () => (report ? sanitizeReportFields(report, settings.redaction) : null),
    [report, settings.redaction],
  );
  const includedSections = useMemo(
    () =>
      report
        ? redaction.sections.filter(
            (section) => report.includedSectionIds.includes(section.sectionId) && section.content.trim(),
          )
        : [],
    [report, redaction.sections],
  );
  const includedCount = report?.includeLogs ? includedSections.length : 0;
  const readiness = useMemo(
    () => (report ? getReportReadiness(report, includedCount) : []),
    [report, includedCount],
  );
  const missingRequired = countMissingRequired(readiness);
  const exportInput: ExportInput | null = useMemo(
    () =>
      report
        ? {
            report,
            sections: redaction.sections,
            redactionSummary: redaction.summary,
            analysis,
          }
        : null,
    [report, redaction.sections, redaction.summary, analysis],
  );
  const shareLogs = useMemo(
    () =>
      report?.includeLogs
        ? includedSections.map((section) => ({
            name: section.name,
            content: section.content,
            redactions: section.redactions,
          }))
        : [],
    [report?.includeLogs, includedSections],
  );
  const originalSections = useMemo(
    () => new Map(sections.map((section) => [section.id, section])),
    [sections],
  );

  useEffect(() => {
    if (wasmAnalysisEnabled()) void preloadWasmAnalysis();
  }, []);

  const createFromLogs = async () => {
    if (contentSections.length === 0) {
      toast({
        title: "No log content",
        description: "Paste or upload a log in the workspace before creating a report.",
        variant: "error",
      });
      return;
    }
    const nextAnalysis = (await analyzeLogsWithFallback(sections)).analysis;
    const nextScan = scanSecrets(sections, settings.redaction);
    const nextRedaction = redactSections(contentSections, nextScan.matches, decisions);
    const nextReport = createReportDraft(nextAnalysis, contentSections, nextRedaction.summary);
    setAnalysis(nextAnalysis);
    setReport(nextReport);
    toast({
      title: "Report created",
      description: "Review the generated fields, add reproduction steps, and check the redactions.",
      variant: "success",
    });
  };

  const rebuild = async () => {
    if (!report) return;
    if (contentSections.length === 0) {
      setConfirmRebuild(false);
      toast({
        title: "No log content",
        description: "Add a log section before rebuilding the report.",
        variant: "error",
      });
      return;
    }
    const nextAnalysis = (await analyzeLogsWithFallback(sections)).analysis;
    const nextScan = scanSecrets(sections, settings.redaction);
    const nextRedaction = redactSections(contentSections, nextScan.matches, decisions);
    const fresh = createReportDraft(nextAnalysis, contentSections, nextRedaction.summary);
    const merged: ReportDraft = {
      ...fresh,
      reproductionSteps: report.reproductionSteps,
      expectedBehavior: report.expectedBehavior,
      actualBehavior: report.actualBehavior,
      environment: report.environment,
      notes: report.notes,
      includeLogs: report.includeLogs,
      includedSectionIds: contentSections.map((section) => section.id),
      createdAt: report.createdAt,
      updatedAt: new Date().toISOString(),
    };
    setAnalysis(nextAnalysis);
    setReport(merged);
    setConfirmRebuild(false);
    toast({
      title: "Report refreshed from logs",
      description: "Automatic fields were rebuilt. Your steps, behavior, environment, and notes were kept.",
      variant: "success",
    });
  };

  const patchEnvironment = (key: keyof EnvironmentDetails, value: string) => {
    if (!report) return;
    updateReport({ environment: { ...report.environment, [key]: value } });
  };

  const updateStep = (index: number, value: string) => {
    if (!report) return;
    updateReport({
      reproductionSteps: report.reproductionSteps.map((step: string, stepIndex: number) =>
        stepIndex === index ? value : step,
      ),
    });
  };

  const addStep = () => {
    if (!report) return;
    if (report.reproductionSteps.length >= MAX_STEPS) {
      toast({
        title: "Step limit reached",
        description: `A report can contain up to ${MAX_STEPS} reproduction steps.`,
        variant: "error",
      });
      return;
    }
    updateReport({ reproductionSteps: [...report.reproductionSteps, ""] });
  };

  const removeStep = (index: number) => {
    if (!report) return;
    updateReport({
      reproductionSteps: report.reproductionSteps.filter((_: string, stepIndex: number) => stepIndex !== index),
    });
  };

  const moveStep = (index: number, direction: -1 | 1) => {
    if (!report) return;
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= report.reproductionSteps.length) return;
    const steps = [...report.reproductionSteps];
    const temp = steps[index];
    steps[index] = steps[nextIndex];
    steps[nextIndex] = temp;
    updateReport({ reproductionSteps: steps });
  };

  const toggleSection = (sectionId: string, checked: boolean) => {
    if (!report) return;
    updateReport({
      includedSectionIds: checked
        ? Array.from(new Set([...report.includedSectionIds, sectionId]))
        : report.includedSectionIds.filter((id: string) => id !== sectionId),
    });
  };

  const selectAllLogs = () => {
    if (!report) return;
    updateReport({
      includedSectionIds: redaction.sections
        .filter((section) => section.content.trim())
        .map((section) => section.sectionId),
    });
  };

  const clearLogs = () => {
    if (!report) return;
    updateReport({ includedSectionIds: [] });
  };

  const toggleIncludeLogs = (checked: boolean) => {
    if (!report) return;
    const includedSectionIds =
      checked && report.includedSectionIds.length === 0
        ? redaction.sections.filter((section) => section.content.trim()).map((section) => section.sectionId)
        : report.includedSectionIds;
    updateReport({ includeLogs: checked, includedSectionIds });
  };

  const scrollToField = (key: string) => {
    const anchor = {
      title: "report-title",
      summary: "report-summary",
      steps: "report-steps",
      expected: "report-expected",
      actual: "report-actual",
      errorMessage: "report-error",
      stackTrace: "report-stack",
      environment: "env-os",
      logs: "include-logs",
      notes: "report-notes",
    }[key];
    if (!anchor) return;
    const element = document.getElementById(anchor);
    if (!element) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
    // Focus the first focusable child if it's an input/textarea/select
    const focusable = element.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "input, textarea, select",
    );
    focusable?.focus();
  };

  if (!hydrated) return <ReportSkeleton />;

  if (!report) {
    return (
      <div className="mx-auto max-w-[920px] px-5 py-16">
        <h1 className="sr-only">Report editor</h1>
        <EmptyState
          icon={<FileText className="size-5" aria-hidden />}
          title="No report draft yet"
          description="Start in the workspace: paste or upload logs, run the analysis, and review detected secrets. DevProof will build a report you can edit here."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Link href="/workspace">
                <Button size="sm">
                  Open workspace
                  <ArrowRight className="size-3.5" aria-hidden />
                </Button>
              </Link>
              <Button
                variant="secondary"
                size="sm"
                onClick={createFromLogs}
                disabled={contentSections.length === 0}
              >
                <ScanSearch className="size-3.5" aria-hidden />
                Create from current logs
              </Button>
            </div>
          }
        />
        {sections.length > 0 ? (
          <div className="panel mx-auto mt-2 max-w-xl p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-medium text-foreground">Current workspace</p>
              <Badge variant="outline" mono>
                {pluralize(contentSections.length, "section")} with content
              </Badge>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              {contentSections.length > 0
                ? "Create a report directly from the logs already in this browser. The generated fields stay editable."
                : "The current sections are empty. Paste a log in the workspace first."}
            </p>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1240px] px-5 py-8 lg:py-10">
      <header className="flex flex-col gap-4 border-b border-border pb-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/workspace" className="mono-label hover:text-muted">
              Workspace
            </Link>
            <span className="text-[11px] text-subtle" aria-hidden>
              /
            </span>
            <p className="mono-label">Report editor</p>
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
            Shape the report before it leaves.
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
            Every field is editable. Generated text comes from the supplied logs; anything DevProof could not
            determine stays marked as missing rather than invented.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/workspace">
            <Button variant="secondary" size="sm">
              Workspace
            </Button>
          </Link>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setConfirmRebuild(true)}
            disabled={contentSections.length === 0}
          >
            <RotateCcw className="size-3.5" aria-hidden />
            Rebuild from logs
          </Button>
        </div>
      </header>

      {!analysis ? (
        <div className="mt-4 flex flex-wrap items-start gap-3 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-warning">The analysis for this report is not in this browser.</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-warning/90">
              Rebuild from the current logs to refresh the automatic fields. Manual fields are preserved.
            </p>
          </div>
          <Button size="xs" onClick={() => setConfirmRebuild(true)} disabled={contentSections.length === 0}>
            Rebuild
          </Button>
        </div>
      ) : stale ? (
        <div className="mt-4 flex flex-wrap items-start gap-3 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-warning">The logs changed after this report was generated.</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-warning/90">
              The current text no longer matches the findings. Rebuild to refresh the title, summary, error, and
              stack trace.
            </p>
          </div>
          <Button size="xs" onClick={() => setConfirmRebuild(true)} disabled={contentSections.length === 0}>
            Rebuild
          </Button>
        </div>
      ) : null}

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          <Panel
            id="basics"
            title="Basics"
            description="The title, summary, category, and extracted error details."
            icon={<FileText className="size-3.5" aria-hidden />}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" mono>
                {pluralize(report.source.errorCount, "error")}
              </Badge>
              <Badge variant="outline" mono>
                {pluralize(report.source.warningCount, "warning")}
              </Badge>
              <Badge variant="outline" mono>
                analyzed {new Date(report.source.analyzedAt).toLocaleDateString("en-US")}
              </Badge>
              {report.source.sectionNames.length > 0 ? (
                <span className="min-w-0 truncate text-[11px] text-subtle">
                  from {report.source.sectionNames.join(", ")}
                </span>
              ) : null}
            </div>

            <Field
              label="Bug title"
              htmlFor="report-title"
              hint="Specific and searchable: name the failure, not the whole log."
            >
              <Input
                id="report-title"
                value={report.title}
                onChange={(event) => updateReport({ title: event.target.value })}
                maxLength={200}
                placeholder="TypeError: Cannot read properties of undefined (reading 'total')"
                autoComplete="off"
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-[220px_minmax(0,1fr)]">
              <Field label="Category" htmlFor="report-category" hint={CATEGORY_DESCRIPTIONS[report.category]}>
                <Select
                  id="report-category"
                  value={report.category}
                  onChange={(event) =>
                    updateReport({ category: event.target.value as ReportDraft["category"] })
                  }
                >
                  {BUG_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="rounded-md border border-border bg-surface-2/40 px-3 py-2">
                <p className="mono-label">Suggested category</p>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  {CATEGORY_LABELS[report.category]} — {CATEGORY_DESCRIPTIONS[report.category]}
                </p>
              </div>
            </div>

            <Field
              label="Summary"
              htmlFor="report-summary"
              hint="Generated from the analysis. Keep it factual; add context without guessing at a root cause."
            >
              <Textarea
                id="report-summary"
                value={report.summary}
                onChange={(event) => updateReport({ summary: event.target.value })}
                rows={5}
                maxLength={8_000}
                placeholder="What failed, where it failed, and how often it appeared in the logs."
              />
            </Field>

            <div className="grid gap-4 lg:grid-cols-2">
              <Field
                label="Error message"
                htmlFor="report-error"
                hint={
                  report.errorMessage.trim()
                    ? "Detected from the primary error line. Edit if it needs context."
                    : "No error message was detected. Add one only if you have evidence for it."
                }
              >
                <Textarea
                  id="report-error"
                  value={report.errorMessage}
                  onChange={(event) => updateReport({ errorMessage: event.target.value })}
                  rows={5}
                  maxLength={12_000}
                  spellCheck={false}
                  className="font-mono text-[12px] leading-relaxed"
                  placeholder="No error message was detected in the supplied logs."
                />
              </Field>
              <Field
                label="Stack trace"
                htmlFor="report-stack"
                hint={
                  report.stackTrace.trim()
                    ? "Recognized frames only. Trim unrelated noise if it helps the reader."
                    : "No recognizable stack trace was detected. The export will mark this as missing."
                }
              >
                <Textarea
                  id="report-stack"
                  value={report.stackTrace}
                  onChange={(event) => updateReport({ stackTrace: event.target.value })}
                  rows={5}
                  maxLength={50_000}
                  spellCheck={false}
                  className="font-mono text-[12px] leading-relaxed"
                  placeholder="No recognizable stack trace was detected in the supplied logs."
                />
              </Field>
            </div>
          </Panel>

          <Panel
            id="behavior"
            title="Behavior and reproduction"
            description="The details a maintainer needs to reproduce and judge the failure."
            icon={<ScanSearch className="size-3.5" aria-hidden />}
          >
            <div>
              <div className="flex items-center justify-between gap-3" id="report-steps">
                <div>
                  <p className="text-xs font-medium text-foreground">Reproduction steps</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-subtle">
                    At least one concrete step. Keep secrets out of the steps.
                  </p>
                </div>
                <Button variant="secondary" size="xs" onClick={addStep} disabled={report.reproductionSteps.length >= MAX_STEPS}>
                  <Plus className="size-3" aria-hidden />
                  Add step
                </Button>
              </div>

              {report.reproductionSteps.length === 0 ? (
                <div className="mt-2 rounded-md border border-dashed border-border bg-surface-2/30 px-3 py-4 text-center">
                  <p className="text-[11px] text-muted">No reproduction steps yet.</p>
                  <p className="mt-0.5 text-[11px] text-subtle">Exports will mark this required field as missing.</p>
                </div>
              ) : (
                <ol className="mt-2 space-y-2">
                  {report.reproductionSteps.map((step: string, index: number) => (
                    <li key={index} className="flex items-start gap-2">
                      <span className="mt-2.5 w-4 shrink-0 text-right font-mono text-[11px] tabular-nums text-subtle">
                        {index + 1}
                      </span>
                      <Textarea
                        value={step}
                        onChange={(event) => updateStep(index, event.target.value)}
                        rows={2}
                        maxLength={2_000}
                        aria-label={`Reproduction step ${index + 1}`}
                        placeholder="Describe one action that leads to the failure…"
                        className="min-h-[52px] flex-1 text-[12px]"
                      />
                      <div className="flex shrink-0 flex-col gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          aria-label={`Move step ${index + 1} up`}
                          disabled={index === 0}
                          onClick={() => moveStep(index, -1)}
                        >
                          <ChevronUp className="size-3" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6"
                          aria-label={`Move step ${index + 1} down`}
                          disabled={index === report.reproductionSteps.length - 1}
                          onClick={() => moveStep(index, 1)}
                        >
                          <ChevronDown className="size-3" aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6 hover:bg-danger-soft hover:text-danger"
                          aria-label={`Remove step ${index + 1}`}
                          onClick={() => removeStep(index)}
                        >
                          <Trash2 className="size-3" aria-hidden />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Field label="Expected behavior" htmlFor="report-expected" hint="What should have happened instead.">
                <Textarea
                  id="report-expected"
                  value={report.expectedBehavior}
                  onChange={(event) => updateReport({ expectedBehavior: event.target.value })}
                  rows={3}
                  maxLength={5_000}
                  placeholder="The request should have returned a priced order."
                />
              </Field>
              <Field label="Actual behavior" htmlFor="report-actual" hint="What happened, based on the logs.">
                <Textarea
                  id="report-actual"
                  value={report.actualBehavior}
                  onChange={(event) => updateReport({ actualBehavior: event.target.value })}
                  rows={3}
                  maxLength={5_000}
                  placeholder="The request failed with a TypeError while calculating the total."
                />
              </Field>
            </div>

            <div>
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-xs font-medium text-foreground">Environment</p>
                <span className="text-[11px] text-subtle">Optional, but often decisive</span>
              </div>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <Field label="Operating system" htmlFor="env-os">
                  <Input
                    id="env-os"
                    value={report.environment.os}
                    onChange={(event) => patchEnvironment("os", event.target.value)}
                    maxLength={200}
                    placeholder="Windows 11, Ubuntu 24.04, macOS 15…"
                    autoComplete="off"
                  />
                </Field>
                <Field label="Runtime / language" htmlFor="env-runtime">
                  <Input
                    id="env-runtime"
                    value={report.environment.runtime}
                    onChange={(event) => patchEnvironment("runtime", event.target.value)}
                    maxLength={200}
                    placeholder="Node 22.11, Python 3.12, JVM 21…"
                    autoComplete="off"
                  />
                </Field>
                <Field label="Browser" htmlFor="env-browser">
                  <Input
                    id="env-browser"
                    value={report.environment.browser}
                    onChange={(event) => patchEnvironment("browser", event.target.value)}
                    maxLength={200}
                    placeholder="Chrome 131, Firefox 133, Safari 18…"
                    autoComplete="off"
                  />
                </Field>
                <Field label="App version / commit" htmlFor="env-version">
                  <Input
                    id="env-version"
                    value={report.environment.appVersion}
                    onChange={(event) => patchEnvironment("appVersion", event.target.value)}
                    maxLength={200}
                    placeholder="v2.4.0, commit 8f3c1a2…"
                    autoComplete="off"
                  />
                </Field>
                <Field label="Deployment target" htmlFor="env-deployment">
                  <Input
                    id="env-deployment"
                    value={report.environment.deployment}
                    onChange={(event) => patchEnvironment("deployment", event.target.value)}
                    maxLength={200}
                    placeholder="Docker, Vercel, Fly.io, local…"
                    autoComplete="off"
                  />
                </Field>
                <Field label="Relevant dependencies" htmlFor="env-dependencies" className="sm:col-span-2">
                  <Input
                    id="env-dependencies"
                    value={report.environment.dependencies}
                    onChange={(event) => patchEnvironment("dependencies", event.target.value)}
                    maxLength={1_000}
                    placeholder="Package names and versions that matter"
                    autoComplete="off"
                  />
                </Field>
              </div>
            </div>

            <Field
              label="Additional notes"
              htmlFor="report-notes"
              hint="Anything else a maintainer should know. Do not paste unredacted secrets here."
            >
              <Textarea
                id="report-notes"
                value={report.notes}
                onChange={(event) => updateReport({ notes: event.target.value })}
                rows={3}
                maxLength={12_000}
                placeholder="Workarounds, suspected related changes, or follow-up context."
              />
            </Field>
          </Panel>

          <Panel
            id="logs"
            title="Redacted logs"
            description="Choose which sanitized sections travel with the report."
            icon={<FileText className="size-3.5" aria-hidden />}
          >
            <Switch
              id="include-logs"
              checked={report.includeLogs}
              onCheckedChange={toggleIncludeLogs}
              label="Include redacted logs"
              description="Only the selected sections below are exported or published. The originals stay in this browser."
            />

            {report.includeLogs ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-subtle">
                    {includedSections.length} of {redaction.sections.filter((section) => section.content.trim()).length} sections
                    selected
                  </p>
                  <div className="flex items-center gap-1.5">
                    <Button variant="ghost" size="xs" onClick={selectAllLogs}>
                      Select all
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={clearLogs}
                      disabled={report.includedSectionIds.length === 0}
                    >
                      Clear
                    </Button>
                  </div>
                </div>

                {redaction.sections.length === 0 ? (
                  <div className="rounded-md border border-dashed border-border bg-surface-2/30 px-3 py-4 text-center">
                    <p className="text-[11px] text-muted">No log sections in the workspace.</p>
                    <Link href="/workspace" className="mt-1 inline-flex text-[11px] text-accent hover:underline">
                      Add logs in the workspace
                    </Link>
                  </div>
                ) : (
                  <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
                    {redaction.sections.map((section) => {
                      const original = originalSections.get(section.sectionId);
                      const empty = !section.content.trim();
                      const checked = report.includedSectionIds.includes(section.sectionId);
                      const lineCount = original ? original.content.split(/\r?\n/).length : 0;
                      return (
                        <li key={section.sectionId} className="bg-surface px-3 py-2">
                          <div className="flex items-start gap-2">
                            <Checkbox
                              checked={checked}
                              disabled={empty}
                              onChange={(event) => toggleSection(section.sectionId, event.target.checked)}
                              className="mt-0.5"
                              aria-label={`Include ${section.name} in the report`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="min-w-0 truncate text-[11px] font-medium text-foreground">
                                  {section.name}
                                </p>
                                <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                                  {pluralize(lineCount, "line")}
                                </Badge>
                                <Badge
                                  variant={section.redactions > 0 ? "accent" : "outline"}
                                  className="px-1.5 py-0 text-[10px]"
                                >
                                  {pluralize(section.redactions, "redaction")}
                                </Badge>
                                {empty ? (
                                  <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
                                    empty
                                  </Badge>
                                ) : null}
                              </div>
                              {!empty ? (
                                <details className="group mt-1">
                                  <summary className="flex cursor-pointer list-none items-center gap-1 text-[10px] text-accent hover:underline [&::-webkit-details-marker]:hidden">
                                    <ChevronDown
                                      className="size-3 transition-transform group-open:rotate-180"
                                      aria-hidden
                                    />
                                    Preview sanitized text
                                  </summary>
                                  <LogView
                                    content={section.content}
                                    maxLines={60}
                                    showLineNumbers={settings.showLineNumbers}
                                    className="mt-1 max-h-48"
                                    label={`Sanitized preview of ${section.name}`}
                                  />
                                </details>
                              ) : null}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {includedSections.length === 0 ? (
                  <p className="rounded-md border border-warning/25 bg-warning-soft px-2.5 py-2 text-[11px] leading-relaxed text-warning">
                    No sections are selected. The report can still be exported, but it will state that no logs were
                    selected.
                  </p>
                ) : null}
              </>
            ) : (
              <div className="rounded-md border border-border bg-surface-2/40 px-3 py-3">
                <p className="text-[11px] text-muted">Logs are excluded from this report.</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-subtle">
                  The export and any shared copy will say that logs were excluded by the author.
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Link href="/workspace" className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline">
                Review secret decisions
                <ArrowRight className="size-3" aria-hidden />
              </Link>
              <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-subtle">
                <Check className="size-3" aria-hidden />
                sanitized text only
              </span>
            </div>
          </Panel>
        </div>

        <aside className="space-y-3">
          <ReadinessPanel items={readiness} missingRequired={missingRequired} onFieldSelect={scrollToField} />
          <ExportPanel
            input={exportInput}
            preferences={settings.redaction}
            missingRequired={missingRequired}
          />
          <RedactionPanel
            summary={redaction.summary}
            fieldRedactions={fieldScan?.redactions ?? 0}
            scanIssues={scan.issues}
            sectionCount={contentSections.length}
          />
          <SharePanel
            report={report}
            logs={shareLogs}
            redactionSummary={redaction.summary}
            customPatterns={settings.redaction.customPatterns}
          />
        </aside>
      </div>

      <Dialog
        open={confirmRebuild}
        onOpenChange={setConfirmRebuild}
        title="Rebuild the automatic fields?"
        description="The report will be refreshed from the current logs and secret review."
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirmRebuild(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={rebuild} disabled={contentSections.length === 0}>
              <RotateCcw className="size-3.5" aria-hidden />
              Rebuild report
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs leading-relaxed text-muted">
          <p>
            Title, summary, category, error message, stack trace, source metadata, and the selected log list are
            regenerated.
          </p>
          <p>
            Reproduction steps, expected and actual behavior, environment details, notes, and the include-logs
            choice are kept as you wrote them.
          </p>
        </div>
      </Dialog>
    </div>
  );
}

function Panel({
  id,
  title,
  description,
  icon,
  children,
}: {
  id: string;
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="panel overflow-hidden" aria-labelledby={`${id}-heading`}>
      <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-border bg-surface-2 text-muted">
          {icon}
        </span>
        <div className="min-w-0">
          <h2 id={`${id}-heading`} className="text-sm font-semibold text-foreground">
            {title}
          </h2>
          <p className="mt-0.5 text-[11px] leading-relaxed text-subtle">{description}</p>
        </div>
      </div>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

function ReportSkeleton() {
  return (
    <div
      className="mx-auto max-w-[1240px] px-5 py-10"
      role="status"
      aria-busy="true"
      aria-label="Loading report editor"
    >
      <span className="sr-only">Loading report editor…</span>
      <div className="h-3 w-32 animate-pulse rounded bg-surface-2" />
      <div className="mt-4 h-9 w-96 max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-3 h-4 w-[34rem] max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <div className="panel h-72 animate-pulse" />
          <div className="panel h-56 animate-pulse" />
        </div>
        <div className="space-y-3">
          <div className="panel h-48 animate-pulse" />
          <div className="panel h-40 animate-pulse" />
        </div>
      </div>
    </div>
  );
}
