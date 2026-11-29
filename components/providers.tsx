"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  SHARES_STORAGE_KEY,
} from "@/lib/constants";
import { emptyDraft, loadDraft, saveDraft, clearDraftStorage } from "@/lib/storage/draft";
import { applyTheme, loadSettings, saveSettings } from "@/lib/storage/preferences";
import type {
  AnalysisResult,
  AppSettings,
  DraftState,
  LogSection,
  RedactionDecision,
  ReportDraft,
  ThemePreference,
} from "@/lib/types";
import { byteSize, cn, uid } from "@/lib/utils";

type SaveStatus = "idle" | "saving" | "saved" | "error";

interface DevProofContextValue {
  settings: AppSettings;
  updateSettings: (updater: AppSettings | ((previous: AppSettings) => AppSettings)) => void;
  setTheme: (theme: ThemePreference) => void;
  draft: DraftState;
  sections: LogSection[];
  hydrated: boolean;
  saveStatus: SaveStatus;
  addSection: (input?: Partial<Pick<LogSection, "name" | "content" | "source" | "fileName">>) => string;
  replaceSections: (sections: LogSection[]) => void;
  updateSection: (id: string, patch: Partial<Pick<LogSection, "name" | "content">>) => void;
  removeSection: (id: string) => void;
  clearWorkspace: () => void;
  setAnalysis: (analysis: AnalysisResult | null) => void;
  setReport: (report: ReportDraft | null) => void;
  updateReport: (patch: Partial<ReportDraft>) => void;
  setDecision: (matchId: string, decision: RedactionDecision) => void;
  setDecisions: (decisions: Record<string, RedactionDecision>) => void;
  resetDecisions: () => void;
  resetEverything: () => Promise<void>;
}

const DevProofContext = createContext<DevProofContextValue | null>(null);

interface ToastOptions {
  title: string;
  description?: string;
  variant?: "default" | "success" | "error";
}

interface ToastItem extends ToastOptions {
  id: string;
}

interface ToastContextValue {
  toast: (options: ToastOptions) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef<Map<string, number>>(new Map());

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((item) => item.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const toast = useCallback(
    (options: ToastOptions) => {
      const id = uid("toast");
      setToasts((current) => [...current.slice(-3), { ...options, id }]);
      const timer = window.setTimeout(() => dismiss(id), 4_500);
      timers.current.set(id, timer);
    },
    [dismiss],
  );

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      activeTimers.forEach((timer) => window.clearTimeout(timer));
      activeTimers.clear();
    };
  }, []);

  const value = useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-[100] flex flex-col items-end gap-2 sm:left-auto sm:w-[380px]"
      >
        {toasts.map((item) => (
          <div
            key={item.id}
            role="status"
            className={cn(
              "animate-in pointer-events-auto flex w-full items-start gap-3 rounded-lg border bg-elevated p-3.5 shadow-[var(--dp-shadow-lg)]",
              item.variant === "error" ? "border-danger/40" : "border-border",
            )}
          >
            <span className="mt-0.5 shrink-0">
              {item.variant === "error" ? (
                <AlertCircle className="size-4 text-danger" aria-hidden />
              ) : item.variant === "success" ? (
                <CheckCircle2 className="size-4 text-success" aria-hidden />
              ) : (
                <span className="block size-1.5 rounded-full bg-accent" aria-hidden />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-foreground">{item.title}</p>
              {item.description ? (
                <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.description}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="rounded p-1 text-subtle transition-colors hover:bg-surface-2 hover:text-foreground"
              aria-label="Dismiss notification"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider.");
  return context;
}

export function DevProofProvider({ children }: { children: ReactNode }) {
  const { toast } = useToast();
  const [settings, setSettingsState] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [draft, setDraft] = useState<DraftState>(emptyDraft);
  const [hydrated, setHydrated] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const lastSaveError = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  useEffect(() => {
    let cancelled = false;
    const loadedSettings = loadSettings();
    setSettingsState(loadedSettings);
    applyTheme(loadedSettings.theme);

    loadDraft().then((loaded) => {
      if (cancelled) return;
      setDraft(loaded);
      setHydrated(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    applyTheme(settings.theme);
    if (settings.theme !== "system" || typeof window === "undefined") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [settings.theme]);

  useEffect(() => {
    if (!hydrated) return;
    setSaveStatus("saving");
    const timer = window.setTimeout(() => {
      saveDraft(draft)
        .then(() => setSaveStatus("saved"))
        .catch(() => {
          setSaveStatus("error");
          if (Date.now() - lastSaveError.current > 15_000) {
            lastSaveError.current = Date.now();
            toast({
              title: "Draft could not be saved locally",
              description: "Browser storage may be full. Export the report to avoid losing work.",
              variant: "error",
            });
          }
        });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [draft, hydrated, toast]);

  const updateSettings = useCallback(
    (updater: AppSettings | ((previous: AppSettings) => AppSettings)) => {
      setSettingsState((previous) => {
        const next = typeof updater === "function" ? updater(previous) : updater;
        saveSettings(next);
        return next;
      });
    },
    [],
  );

  const setTheme = useCallback(
    (theme: ThemePreference) => {
      updateSettings((previous) => ({ ...previous, theme }));
    },
    [updateSettings],
  );

  const addSection = useCallback(
    (input?: Partial<Pick<LogSection, "name" | "content" | "source" | "fileName">>) => {
      if (draftRef.current.sections.length >= settings.files.maxSections) return "";
      const id = uid("sec");
      setDraft((previous) => {
        if (previous.sections.length >= settings.files.maxSections) return previous;
        const content = input?.content ?? "";
        const fileName = input?.fileName;
        const name =
          input?.name?.trim() ||
          (fileName ? fileName : `Log ${previous.sections.length + 1}`);
        return {
          ...previous,
          sections: [
            ...previous.sections,
            {
              id,
              name: name.slice(0, 120),
              source: input?.source ?? "paste",
              content,
              createdAt: new Date().toISOString(),
              fileName,
              bytes: byteSize(content),
            },
          ],
        };
      });
      return id;
    },
    [settings.files.maxSections],
  );

  const replaceSections = useCallback((nextSections: LogSection[]) => {
    setDraft({
      sections: nextSections.slice(0, settings.files.maxSections),
      analysis: null,
      report: null,
      decisions: {},
    });
  }, [settings.files.maxSections]);

  const updateSection = useCallback(
    (id: string, patch: Partial<Pick<LogSection, "name" | "content">>) => {
      setDraft((previous) => ({
        ...previous,
        sections: previous.sections.map((section) => {
          if (section.id !== id) return section;
          const content = patch.content ?? section.content;
          return {
            ...section,
            ...patch,
            name: (patch.name ?? section.name).slice(0, 120),
            content,
            bytes: byteSize(content),
          };
        }),
      }));
    },
    [],
  );

  const removeSection = useCallback((id: string) => {
    setDraft((previous) => ({
      ...previous,
      sections: previous.sections.filter((section) => section.id !== id),
      report: previous.report
        ? {
            ...previous.report,
            includedSectionIds: previous.report.includedSectionIds.filter((sectionId) => sectionId !== id),
          }
        : null,
      decisions: Object.fromEntries(
        Object.entries(previous.decisions).filter(([matchId]) => !matchId.startsWith(`${id}:`)),
      ),
    }));
  }, []);

  const clearWorkspace = useCallback(() => {
    setDraft((previous) => ({ ...previous, sections: [], analysis: null, report: null, decisions: {} }));
  }, []);

  const setAnalysis = useCallback((analysis: AnalysisResult | null) => {
    setDraft((previous) => ({ ...previous, analysis }));
  }, []);

  const setReport = useCallback((report: ReportDraft | null) => {
    setDraft((previous) => ({ ...previous, report }));
  }, []);

  const updateReport = useCallback((patch: Partial<ReportDraft>) => {
    setDraft((previous) =>
      previous.report
        ? {
            ...previous,
            report: {
              ...previous.report,
              ...patch,
              updatedAt: new Date().toISOString(),
            },
          }
        : previous,
    );
  }, []);

  const setDecision = useCallback((matchId: string, decision: RedactionDecision) => {
    setDraft((previous) => ({
      ...previous,
      decisions: { ...previous.decisions, [matchId]: decision },
    }));
  }, []);

  const setDecisions = useCallback((decisions: Record<string, RedactionDecision>) => {
    setDraft((previous) => ({ ...previous, decisions: { ...previous.decisions, ...decisions } }));
  }, []);

  const resetDecisions = useCallback(() => {
    setDraft((previous) => ({ ...previous, decisions: {} }));
  }, []);

  const resetEverything = useCallback(async () => {
    setDraft(emptyDraft());
    setSettingsState(DEFAULT_SETTINGS);
    applyTheme(DEFAULT_SETTINGS.theme);
    try {
      await clearDraftStorage();
      if (typeof localStorage !== "undefined") {
        localStorage.removeItem(SETTINGS_STORAGE_KEY);
        localStorage.removeItem(SHARES_STORAGE_KEY);
      }
    } catch {
      // Storage may be unavailable; the in-memory state is still reset.
    }
    toast({
      title: "Local data cleared",
      description: "Drafts, settings, and deletion keys stored in this browser were removed.",
      variant: "success",
    });
  }, [toast]);

  const value = useMemo<DevProofContextValue>(
    () => ({
      settings,
      updateSettings,
      setTheme,
      draft,
      sections: draft.sections,
      hydrated,
      saveStatus,
      addSection,
      replaceSections,
      updateSection,
      removeSection,
      clearWorkspace,
      setAnalysis,
      setReport,
      updateReport,
      setDecision,
      setDecisions,
      resetDecisions,
      resetEverything,
    }),
    [
      settings,
      updateSettings,
      setTheme,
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
      updateReport,
      setDecision,
      setDecisions,
      resetDecisions,
      resetEverything,
    ],
  );

  return <DevProofContext.Provider value={value}>{children}</DevProofContext.Provider>;
}

export function useDevProof(): DevProofContextValue {
  const context = useContext(DevProofContext);
  if (!context) throw new Error("useDevProof must be used inside DevProofProvider.");
  return context;
}
