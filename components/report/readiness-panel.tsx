"use client";

import { AlertTriangle, Check, Circle, ListChecks } from "lucide-react";
import type { ReadinessItem } from "@/lib/report";
import { cn, pluralize } from "@/lib/utils";

export function ReadinessPanel({
  items,
  missingRequired,
  onFieldSelect,
}: {
  items: ReadinessItem[];
  missingRequired: number;
  onFieldSelect?: (key: string) => void;
}) {
  const required = items.filter((item) => item.required);
  const completeRequired = required.filter((item) => item.complete).length;
  const percent = required.length === 0 ? 100 : Math.round((completeRequired / required.length) * 100);

  const fieldAnchors: Record<string, string> = {
    title: "#report-title",
    summary: "#report-summary",
    steps: "#report-steps",
    expected: "#report-expected",
    actual: "#report-actual",
    errorMessage: "#report-error",
    stackTrace: "#report-stack",
    environment: "#env-os",
    logs: "#include-logs",
    notes: "#report-notes",
  };

  return (
    <div className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <ListChecks className="size-3.5 text-accent" aria-hidden />
          <h2 className="text-xs font-semibold text-foreground">Report readiness</h2>
        </div>
        <span className="font-mono text-[9px] tabular-nums text-subtle">
          {completeRequired}/{required.length} required
        </span>
      </div>

      <div className="p-4">
        <div
          className="h-1.5 overflow-hidden rounded-full bg-surface-2"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label="Required report fields completed"
        >
          <div
            className={cn("h-full rounded-full transition-[width] duration-300", percent === 100 ? "bg-success" : "bg-accent")}
            style={{ width: `${percent}%` }}
          />
        </div>

        <p className="mt-2 text-[10px] leading-relaxed text-muted">
          {missingRequired === 0
            ? "Every required field is complete. Optional details still make the report easier to act on."
            : `${pluralize(missingRequired, "required field")} still missing. Click a field below to jump to it.`}
        </p>

        <ul className="mt-3 space-y-1.5">
          {items.map((item) => {
            const isMissing = !item.complete && item.required;
            const anchor = fieldAnchors[item.key];
            return (
              <li key={item.key} className="flex items-start gap-2">
                <span
                  className={cn(
                    "mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-full border",
                    item.complete
                      ? "border-success/30 bg-success-soft text-success"
                      : item.required
                        ? "border-warning/30 bg-warning-soft text-warning"
                        : "border-border bg-surface-2 text-subtle",
                  )}
                  aria-hidden
                >
                  {item.complete ? <Check className="size-2.5" /> : <Circle className="size-2" />}
                </span>
                <div className="min-w-0 flex-1">
                  {isMissing && anchor && onFieldSelect ? (
                    <a
                      href={anchor}
                      onClick={(event) => {
                        event.preventDefault();
                        onFieldSelect(item.key);
                      }}
                      className={cn(
                        "block min-w-0 truncate text-[10.5px] leading-snug text-foreground hover:underline",
                        item.complete ? "text-muted" : "text-foreground",
                      )}
                    >
                      {item.label}
                      <span className="ml-1 text-[8px] uppercase tracking-[0.06em] text-subtle">required</span>
                    </a>
                  ) : (
                    <p
                      className={cn(
                        "text-[10.5px] leading-snug",
                        item.complete ? "text-muted" : item.required ? "text-foreground" : "text-subtle",
                      )}
                    >
                      {item.label}
                      {item.required ? <span className="ml-1 text-[8px] uppercase tracking-[0.06em] text-subtle">required</span> : null}
                    </p>
                  )}
                  {!item.complete && item.detail ? (
                    <p className="mt-0.5 text-[9.5px] leading-relaxed text-subtle">{item.detail}</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>

        {missingRequired > 0 ? (
          <p className="mt-3 flex items-start gap-1.5 rounded-md border border-warning/20 bg-warning-soft px-2.5 py-2 text-[9.5px] leading-relaxed text-warning">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
            Exports will list these fields under “Missing information”.
          </p>
        ) : null}
      </div>
    </div>
  );
}
