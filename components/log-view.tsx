"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";

function renderHighlighted(line: string) {
  const parts = line.split(/(\[REDACTED:[^\]]+\])/g);
  return parts.map((part, index) =>
    part.startsWith("[REDACTED:") ? (
      <mark
        key={index}
        className="rounded-[3px] border border-accent/20 bg-accent-soft px-1 py-0.5 font-medium text-accent"
      >
        {part}
      </mark>
    ) : (
      <span key={index}>{part}</span>
    ),
  );
}

export function LogView({
  content,
  errorLines = [],
  warningLines = [],
  maxLines,
  showLineNumbers = true,
  className,
  label = "Log preview",
}: {
  content: string;
  errorLines?: number[];
  warningLines?: number[];
  maxLines?: number;
  showLineNumbers?: boolean;
  className?: string;
  label?: string;
}) {
  const errorSet = useMemo(() => new Set(errorLines), [errorLines]);
  const warningSet = useMemo(() => new Set(warningLines), [warningLines]);
  const lines = useMemo(() => {
    const all = content.split(/\r?\n/);
    return typeof maxLines === "number" ? all.slice(0, maxLines) : all;
  }, [content, maxLines]);

  return (
    <div
      role="region"
      aria-label={label}
      className={cn(
        "log-surface overflow-auto p-0 text-[11px] leading-[1.7]",
        className,
      )}
    >
      <div className="min-w-full py-2">
        {lines.map((line, index) => {
          const lineNumber = index + 1;
          const isError = errorSet.has(lineNumber);
          const isWarning = warningSet.has(lineNumber);
          return (
            <div
              key={lineNumber}
              className={cn(
                "flex min-h-[1.7em] items-start gap-3 border-l-2 border-transparent px-2",
                isError && "border-l-danger/60 bg-danger-soft/60",
                isWarning && !isError && "border-l-warning/50 bg-warning-soft/50",
              )}
            >
              {showLineNumbers ? (
                <span className="w-7 shrink-0 select-none pt-px text-right text-[10px] tabular-nums text-subtle/70">
                  {lineNumber}
                </span>
              ) : null}
              <span
                className={cn(
                  "min-w-0 whitespace-pre-wrap break-words",
                  isError ? "text-foreground" : isWarning ? "text-foreground/90" : "text-muted",
                )}
              >
                {renderHighlighted(line) || " "}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
