import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, SHARES_STORAGE_KEY } from "@/lib/constants";
import type { AppSettings, ShareRecord, ThemePreference } from "@/lib/types";
import { normalizeSettings } from "@/lib/validation";
import { safeJsonParse } from "@/lib/utils";

export function loadSettings(): AppSettings {
  if (typeof localStorage === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = safeJsonParse<unknown>(localStorage.getItem(SETTINGS_STORAGE_KEY), null);
    return normalizeSettings(raw);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function resolveTheme(theme: ThemePreference): "light" | "dark" {
  if (theme === "light" || theme === "dark") return theme;
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyTheme(theme: ThemePreference): "light" | "dark" {
  const resolved = resolveTheme(theme);
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", resolved === "dark");
    document.documentElement.style.colorScheme = resolved;
  }
  return resolved;
}

function isShareRecord(value: unknown): value is ShareRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.url === "string" &&
    typeof record.title === "string" &&
    typeof record.createdAt === "string" &&
    typeof record.expiresAt === "string" &&
    typeof record.deleteToken === "string"
  );
}

export function loadShares(): ShareRecord[] {
  if (typeof localStorage === "undefined") return [];
  const parsed = safeJsonParse<unknown>(localStorage.getItem(SHARES_STORAGE_KEY), []);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isShareRecord).slice(0, 50);
}

export function saveShares(shares: ShareRecord[]): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    localStorage.setItem(SHARES_STORAGE_KEY, JSON.stringify(shares.slice(0, 50)));
    return true;
  } catch {
    return false;
  }
}

export function addShare(record: ShareRecord): ShareRecord[] {
  const existing = loadShares().filter((share) => share.id !== record.id);
  const next = [record, ...existing].slice(0, 50);
  saveShares(next);
  return next;
}

export function removeShareRecord(id: string): ShareRecord[] {
  const next = loadShares().filter((share) => share.id !== id);
  saveShares(next);
  return next;
}

export function findShare(id: string): ShareRecord | undefined {
  return loadShares().find((share) => share.id === id);
}

export async function estimateStorage(): Promise<{ usage: number; quota: number } | null> {
  if (typeof navigator === "undefined" || !navigator.storage?.estimate) return null;
  try {
    const estimate = await navigator.storage.estimate();
    return { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
  } catch {
    return null;
  }
}
