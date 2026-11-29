import { BUG_CATEGORIES, DRAFT_IDB_KEY, LIMITS } from "@/lib/constants";
import type {
  AnalysisResult,
  DraftState,
  EnvironmentDetails,
  LogSection,
  RedactionDecision,
  ReportDraft,
} from "@/lib/types";
import { byteSize } from "@/lib/utils";
import { clearFallbackStorage, storageDelete, storageGet, storageSet } from "./idb";

export function emptyDraft(): DraftState {
  return { sections: [], analysis: null, report: null, decisions: {} };
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function normalizeSection(raw: unknown): LogSection | null {
  if (!raw || typeof raw !== "object") return null;
  const section = raw as Record<string, unknown>;
  if (typeof section.id !== "string" || typeof section.content !== "string") return null;
  const source = section.source === "upload" ? "upload" : "paste";
  return {
    id: section.id,
    name: asString(section.name, "Log section").slice(0, 120),
    source,
    content: section.content.slice(0, LIMITS.maxSectionChars),
    createdAt: asString(section.createdAt, new Date().toISOString()),
    fileName: typeof section.fileName === "string" ? section.fileName : undefined,
    bytes: byteSize(section.content.slice(0, LIMITS.maxSectionChars)),
  };
}

function normalizeEnvironment(raw: unknown): EnvironmentDetails {
  const environment = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    os: asString(environment.os).slice(0, 200),
    runtime: asString(environment.runtime).slice(0, 200),
    browser: asString(environment.browser).slice(0, 200),
    appVersion: asString(environment.appVersion).slice(0, 200),
    deployment: asString(environment.deployment).slice(0, 200),
    dependencies: asString(environment.dependencies).slice(0, 1_000),
  };
}

function normalizeReport(raw: unknown): ReportDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const report = raw as Record<string, unknown>;
  const category =
    typeof report.category === "string" && (BUG_CATEGORIES as readonly string[]).includes(report.category)
      ? (report.category as ReportDraft["category"])
      : "unknown";
  const source = report.source && typeof report.source === "object" ? (report.source as Record<string, unknown>) : {};
  const now = new Date().toISOString();
  return {
    version: 1,
    title: asString(report.title).slice(0, LIMITS.maxReportTitle),
    summary: asString(report.summary).slice(0, 8_000),
    category,
    errorMessage: asString(report.errorMessage).slice(0, LIMITS.maxReportText),
    stackTrace: asString(report.stackTrace).slice(0, 50_000),
    reproductionSteps: Array.isArray(report.reproductionSteps)
      ? report.reproductionSteps.filter((step): step is string => typeof step === "string").slice(0, 20)
      : [],
    expectedBehavior: asString(report.expectedBehavior).slice(0, 5_000),
    actualBehavior: asString(report.actualBehavior).slice(0, 5_000),
    environment: normalizeEnvironment(report.environment),
    notes: asString(report.notes).slice(0, LIMITS.maxReportText),
    includeLogs: asBoolean(report.includeLogs, true),
    includedSectionIds: Array.isArray(report.includedSectionIds)
      ? report.includedSectionIds.filter((id): id is string => typeof id === "string").slice(0, LIMITS.maxSections)
      : [],
    createdAt: asString(report.createdAt, now),
    updatedAt: asString(report.updatedAt, now),
    source: {
      sectionNames: Array.isArray(source.sectionNames)
        ? source.sectionNames.filter((name): name is string => typeof name === "string").slice(0, LIMITS.maxSections)
        : [],
      analyzedAt: asString(source.analyzedAt, now),
      errorCount: typeof source.errorCount === "number" ? source.errorCount : 0,
      warningCount: typeof source.warningCount === "number" ? source.warningCount : 0,
    },
  };
}

function isAnalysis(value: unknown): value is AnalysisResult {
  if (!value || typeof value !== "object") return false;
  const analysis = value as Record<string, unknown>;
  return (
    analysis.version === 1 &&
    typeof analysis.signature === "string" &&
    typeof analysis.analyzedAt === "string" &&
    Array.isArray(analysis.errors) &&
    Array.isArray(analysis.warnings) &&
    Array.isArray(analysis.frames) &&
    Array.isArray(analysis.sections) &&
    Array.isArray(analysis.files) &&
    Array.isArray(analysis.timestamps) &&
    Array.isArray(analysis.repeated) &&
    Array.isArray(analysis.related)
  );
}

export async function loadDraft(): Promise<DraftState> {
  try {
    const raw = await storageGet<unknown>(DRAFT_IDB_KEY);
    if (!raw || typeof raw !== "object") return emptyDraft();
    const draft = raw as Record<string, unknown>;
    const sections = Array.isArray(draft.sections)
      ? draft.sections
          .map(normalizeSection)
          .filter((section): section is LogSection => section !== null)
          .slice(0, LIMITS.maxSections)
      : [];
    const analysis = isAnalysis(draft.analysis) ? draft.analysis : null;
    const report = normalizeReport(draft.report);
    const decisions: Record<string, RedactionDecision> = {};
    if (draft.decisions && typeof draft.decisions === "object") {
      let count = 0;
      for (const [key, value] of Object.entries(draft.decisions as Record<string, unknown>)) {
        if (count >= 10_000) break;
        if (value === "redact" || value === "keep") {
          decisions[key] = value;
          count += 1;
        }
      }
    }
    return { sections, analysis, report, decisions };
  } catch {
    return emptyDraft();
  }
}

export async function saveDraft(draft: DraftState): Promise<void> {
  await storageSet(DRAFT_IDB_KEY, draft);
}

export async function clearDraftStorage(): Promise<void> {
  await storageDelete(DRAFT_IDB_KEY);
  await clearFallbackStorage();
}
