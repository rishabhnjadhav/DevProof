"use client";

import React, { useEffect, useState } from "react";
import { ArrowLeft, Loader2, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useToast, useDevProof } from "@/components/providers";
import { Field, Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from "@/lib/constants";
import { loadSettings, saveSettings } from "@/lib/storage/preferences";
import { clearFallbackStorage } from "@/lib/storage/idb";
import { normalizeSettings } from "@/lib/validation";
import { validateCustomPattern, isPotentiallyUnsafePattern } from "@/lib/secrets";
import type { AppSettings, CustomPattern, RedactionPreferences } from "@/lib/types";

export default function SettingsPage({
  params,
}: {
  params: Promise<{}>;
}): React.ReactNode {
  const { toast } = useToast();
  const {
    settings,
    updateSettings,
    setTheme: setThemeContext,
  } = useDevProof();

  const [localSettings, setLocalSettings] = useState<AppSettings>(() => loadSettings());
  const [editingCustomPattern, setEditingCustomPattern] = useState<string | null>(null);
  const [newPatternName, setNewPatternName] = useState("");
  const [newPatternPattern, setNewPatternPattern] = useState("");
  const [newPatternFlags, setNewPatternFlags] = useState("gi");
  const [isValidatingPattern, setIsValidatingPattern] = useState(false);
  const [validateError, setValidateError] = useState<string | null>(null);
  const [patternsList, setPatternsList] = useState<CustomPattern[]>(() => {
    const loaded = localSettings.redaction.customPatterns || [];
    return loaded.length > 0 ? loaded : [];
  });

  useEffect(() => {
    setThemeContext(localSettings.theme);
  }, [localSettings.theme, setThemeContext]);

  const toggleTheme = (theme: "light" | "dark" | "system") => {
    setThemeContext(theme);
    updateSettings((previous) => ({ ...previous, theme }));
  };

  const handleSave = async () => {
    const normalized = normalizeSettings(localSettings);
    setLocalSettings(normalized);
    const ok = saveSettings(normalized);
    if (!ok) {
      toast({
        title: "Settings could not be saved locally",
        description: "Browser storage may be full. Your session is unchanged.",
        variant: "error",
      });
    } else {
      toast({ title: "Settings saved", variant: "success" });
    }
  };

  const handleDelete = async () => {
    if (typeof window === "undefined") return;
    try {
      clearFallbackStorage();
      localStorage.removeItem(SETTINGS_STORAGE_KEY);
      localStorage.removeItem("devproof.shares.v1");
      setLocalSettings(DEFAULT_SETTINGS);
      setThemeContext("system");
      toast({ title: "Local data cleared", variant: "success" });
    } catch {
      toast({ title: "Could not clear local data", variant: "error" });
    }
  };

  const handleAddPattern = () => {
    if (!newPatternName.trim() || !newPatternPattern.trim()) {
      toast({ title: "Incomplete pattern", description: "Give the pattern a name and regex.", variant: "error" });
      return;
    }
    setIsValidatingPattern(true);
    setValidateError(null);
    const validation = validateCustomPattern(newPatternPattern, newPatternFlags);
    setIsValidatingPattern(false);
    if (!validation.ok) {
      setValidateError(validation.error);
      toast({ title: "Invalid pattern", description: validation.error, variant: "error" });
      return;
    }
    const newPattern: CustomPattern = {
      id: Date.now().toString(36),
      name: newPatternName,
      pattern: newPatternPattern,
      flags: validation.flags,
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    setPatternsList((prev) => [...prev, newPattern]);
    setNewPatternName("");
    setNewPatternPattern("");
    setNewPatternFlags("gi");
    toast({ title: "Pattern added", variant: "success" });
  };

  const handleRemovePattern = (id: string) => {
    setPatternsList((prev) => prev.filter((pattern) => pattern.id !== id));
    toast({ title: "Pattern removed", variant: "success" });
  };

  const togglePreference = (key: Exclude<keyof RedactionPreferences, "customPatterns">) => {
    updateSettings((previous) => {
      const nextRedaction = { ...previous.redaction } as unknown as Record<string, boolean>;
      nextRedaction[key] = !nextRedaction[key];
      return { ...previous, redaction: nextRedaction as unknown as RedactionPreferences };
    });
  };

  const updateFileLimit = (key: keyof AppSettings["files"], value: number) => {
    updateSettings((previous) => ({ ...previous, files: { ...previous.files, [key]: value } }));
  };

  return (
    <div className="mx-auto max-w-[1080px] px-5 py-8 lg:py-10">
      <header className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="mono-label">Settings</p>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] sm:text-[1.8rem] sm:leading-[1.1]">
            Preferences
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => {}} title="Reset all data">
            <ArrowLeft className="size-3.5" aria-hidden />
            Reset
          </Button>
          <Button variant="ghost" size="sm" title="Clear local data only">
            <Trash2 className="size-3.5" aria-hidden />
            Clear
          </Button>
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          <div className="panel overflow-hidden">
            <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
              <Badge variant="outline" mono className="size-3.5">
                {settings.theme === "system" ? "system" : settings.theme}
              </Badge>
              <h2 className="text-sm font-semibold text-foreground">Theme</h2>
            </div>
            <div className="p-4">
              <Switch
                id="theme-dark"
                checked={settings.theme !== "system"}
                onCheckedChange={(checked) => toggleTheme(checked ? "dark" : "light")}
                label="Dark mode"
                description="Force light or dark mode regardless of system setting."
              />
              <p className="mt-1 text-xs text-subtle">
                When "system" is selected, DevProof follows the operating system's color scheme preference.
              </p>
            </div>
          </div>

          <div className="panel overflow-hidden">
            <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
              <Badge variant="outline" mono className="size-3.5 text-[11px]">
                {settings.showLineNumbers ? "on" : "off"}
              </Badge>
              <h2 className="text-sm font-semibold text-foreground">Show line numbers</h2>
            </div>
            <div className="p-4">
              <Switch
                id="show-line-numbers"
                checked={settings.showLineNumbers}
                onCheckedChange={(checked) =>
                  updateSettings((previous) => ({ ...previous, showLineNumbers: checked }))
                }
                label="Show line numbers"
                description="Display line numbers in log sections."
              />
            </div>
          </div>

          <div className="panel overflow-hidden">
            <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
              <span className="text-[11px] text-muted">Redaction preferences</span>
            </div>
            <div className="p-4">
              <p className="text-[11px] leading-relaxed text-muted">
                These controls determine which patterns are active during scanning. "Keep" restores false positives
                that the server re-scans and re-redacts anyway.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  { label: "Emails", key: "emails" as const },
                  { label: "Passwords", key: "passwords" as const },
                  { label: "API keys", key: "apiKeys" as const },
                  { label: "Bearer tokens", key: "bearerTokens" as const },
                  { label: "Private keys", key: "privateKeys" as const },
                  { label: "Connection strings", key: "connectionStrings" as const },
                  { label: "Cloud credentials", key: "cloudCredentials" as const },
                  { label: "High-entropy secrets", key: "highEntropy" as const },
                ].map(({ label, key }) => {
                  const preferenceKey = key as Exclude<keyof RedactionPreferences, "customPatterns">;
                  return (
                    <label key={key} className="flex items-center gap-3 rounded-md border border-border bg-surface-2/40 px-3 py-2 text-[11px] leading-relaxed">
                      <input
                        type="checkbox"
                        checked={settings.redaction[preferenceKey] ?? true}
                        onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                          togglePreference(preferenceKey)
                        }
                        className="rounded border border-current bg-surface-2 peer"
                      />
                      <span className="text-foreground">{label}</span>
                    </label>
                  );
                })}
                {patternsList.length > 0 ? (
                  <div className="mt-2 rounded-md border border-border bg-surface-2/40 p-3">
                    <p className="text-[11px] text-muted">Custom patterns</p>
                    <ul className="space-y-1.5">
                      {patternsList.map((pattern) => (
                        <li key={pattern.id} className="flex items-center gap-2 text-[10px] text-subtle">
                          <span className="flex-1 truncate">{pattern.name}</span>
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px]">{pattern.id}</Badge>
                          <Button variant="ghost" size="icon" onClick={() => handleRemovePattern(pattern.id)} aria-label="Remove pattern">
                            <Trash2 className="size-3" aria-hidden />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="panel overflow-hidden">
            <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
              <span className="text-[11px] text-muted">File limits</span>
            </div>
            <div className="p-4">
              <Field label="Max file size (MB)" htmlFor="settings-max-file" hint="Per-file upload limit. 0.25 to 5. Default 2.">
                <Input
                  id="settings-max-file"
                  type="number"
                  min={0.25}
                  max={5}
                  step={0.25}
                  value={settings.files.maxFileSizeMb}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    updateFileLimit("maxFileSizeMb", Number(event.target.value))
                  }
                  className="w-24"
                />
              </Field>
              <Field label="Max total size (MB)" htmlFor="settings-max-total" hint="Combined upload limit. 1 to 12. Default 8.">
                <Input
                  id="settings-max-total"
                  type="number"
                  min={1}
                  max={12}
                  step={0.25}
                  value={settings.files.maxTotalSizeMb}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    updateFileLimit("maxTotalSizeMb", Number(event.target.value))
                  }
                  className="w-24"
                />
              </Field>
              <Field label="Max sections" htmlFor="settings-max-sections" hint="1 to 20. Default 10. Reduces workspace panel density.">
                <Input
                  id="settings-max-sections"
                  type="number"
                  min={1}
                  max={20}
                  step={1}
                  value={settings.files.maxSections}
                  onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
                    updateFileLimit("maxSections", Number(event.target.value))
                  }
                  className="w-24"
                />
              </Field>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setEditingCustomPattern("add")}
            className="w-full"
          >
            <Loader2 className="size-3.5" aria-hidden />
            Add custom pattern
          </Button>

          <Dialog
            open={editingCustomPattern !== null}
            onOpenChange={(open) => {
              if (!open) {
                setEditingCustomPattern(null);
                setValidateError(null);
              }
            }}
            title="Add custom pattern"
            description="A regex pattern with flags to detect additional secrets in logs."
            size="md"
            footer={
              <>
                <Button variant="ghost" size="sm" onClick={() => setEditingCustomPattern(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" onClick={handleAddPattern} disabled={isValidatingPattern}>
                  {isValidatingPattern ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : "Add"}
                </Button>
              </>
            }
          >
            <div className="space-y-3">
              <Input
                value={newPatternName}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) => setNewPatternName(event.target.value)}
                placeholder="Pattern name"
                aria-label="Custom pattern name"
              />
              <Textarea
                value={newPatternPattern}
                onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => setNewPatternPattern(event.target.value)}
                placeholder="Regular expression"
                aria-label="Custom pattern regex"
              />
              <Input
                value={newPatternFlags}
                onChange={(event: React.ChangeEvent<HTMLInputElement>) => setNewPatternFlags(event.target.value)}
                placeholder="Flags (g, i, m, s, u, y)"
                aria-label="Regex flags"
              />
              {validateError ? (
                <p className="text-[10px] text-warning">{validateError}</p>
              ) : null}
              <p className="text-xs text-subtle">
                {"Must not contain nested quantifiers that freeze the browser. "}
                {isPotentiallyUnsafePattern(newPatternPattern) ? "Unsafe pattern" : "OK"}
              </p>
            </div>
          </Dialog>

          <Dialog
            open={editingCustomPattern === "reset"}
            onOpenChange={(open) => {
              if (!open) setEditingCustomPattern(null);
            }}
            title="Reset to defaults"
            description="This clears all local storage and resets settings, report draft, and published reports."
            size="sm"
            footer={
              <>
                <Button variant="ghost" size="sm" onClick={() => setEditingCustomPattern(null)}>
                  Cancel
                </Button>
                <Button variant="danger" size="sm" onClick={handleDelete} disabled={localSettings === DEFAULT_SETTINGS}>
                  Reset everything
                </Button>
              </>
            }
          >
            <p className="text-xs leading-relaxed text-muted">
              This removes all stored data from this browser: drafts, settings, redaction preferences, custom patterns,
              and published report deletion keys.
            </p>
          </Dialog>
        </div>

        <aside className="space-y-3">
          <div className="panel overflow-hidden">
            <div className="flex items-start gap-2.5 border-b border-border px-4 py-3">
              <span className="text-[11px] text-muted">Export fallback</span>
            </div>
            <div className="p-4">
              <p className="text-[11px] leading-relaxed text-muted">
                Export formats available locally even when sharing is disabled.
              </p>
              <ul className="mt-2 space-y-1.5">
                <li className="flex items-center gap-1.5">
                  <Badge variant="outline" className="size-3">md</Badge>
                  <span className="text-foreground">Markdown</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Badge variant="outline" className="size-3">json</Badge>
                  <span className="text-foreground">JSON</span>
                </li>
                <li className="flex items-center gap-1.5">
                  <Badge variant="outline" className="size-3">html</Badge>
                  <span className="text-foreground">Standalone HTML</span>
                </li>
              </ul>
              <p className="mt-2 text-xs text-subtle">Generated in this browser; no data leaves unless you publish.</p>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
