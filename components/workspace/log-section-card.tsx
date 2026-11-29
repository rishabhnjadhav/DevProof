"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp, ClipboardPaste, FileText, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { LogSection } from "@/lib/types";
import { cn, formatBytes, pluralize } from "@/lib/utils";

export function LogSectionCard({
  section,
  index,
  onUpdate,
  onRemove,
  showLineNumbers,
  invalid,
}: {
  section: LogSection;
  index: number;
  onUpdate: (patch: Partial<Pick<LogSection, "name" | "content">>) => void;
  onRemove: () => void;
  showLineNumbers: boolean;
  invalid?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const lineCount = section.content ? section.content.split(/\r?\n/).length : 0;

  return (
    <section
      className={cn(
        "panel-flat overflow-hidden",
        invalid && "border-danger/50",
      )}
      aria-label={`Log section ${index + 1}: ${section.name}`}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-2/40 px-3 py-2">
        <span className="grid size-6 shrink-0 place-items-center rounded border border-border bg-surface text-subtle">
          {section.source === "upload" ? (
            <FileText className="size-3" aria-hidden />
          ) : (
            <ClipboardPaste className="size-3" aria-hidden />
          )}
        </span>
        <input
          value={section.name}
          onChange={(event) => onUpdate({ name: event.target.value })}
          maxLength={120}
          aria-label={`Name for log section ${index + 1}`}
          className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-xs font-medium text-foreground transition-colors hover:border-border focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-[var(--dp-ring)]"
        />
        <Badge variant="outline" mono className="hidden sm:inline-flex">
          {section.source === "upload" ? "uploaded" : "pasted"}
        </Badge>
        <span className="hidden font-mono text-[10px] tabular-nums text-subtle sm:inline">
          {pluralize(lineCount, "line")} · {formatBytes(section.bytes)}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? `Expand ${section.name}` : `Collapse ${section.name}`}
            aria-expanded={!collapsed}
          >
            {collapsed ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronUp className="size-3.5" aria-hidden />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onRemove}
            aria-label={`Remove ${section.name}`}
            className="hover:bg-danger-soft hover:text-danger"
          >
            <Trash2 className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>

      {!collapsed ? (
        <div className="p-2.5">
          <textarea
            id={`log-content-${section.id}`}
            value={section.content}
            onChange={(event) => onUpdate({ content: event.target.value })}
            placeholder={
              index === 0
                ? "Paste terminal output, a stack trace, or an application error here…"
                : "Paste another log section…"
            }
            spellCheck={false}
            aria-label={`Content for ${section.name}`}
            aria-invalid={invalid || undefined}
            className="block max-h-[460px] min-h-[190px] w-full resize-y rounded-md border border-border bg-surface-2/35 px-3 py-2.5 font-mono text-[11.5px] leading-[1.7] text-foreground transition-colors placeholder:font-sans placeholder:text-xs placeholder:text-subtle hover:border-border-strong focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-[var(--dp-ring)]"
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-0.5 text-[10px] text-subtle">
            <span className="font-mono tabular-nums sm:hidden">
              {pluralize(lineCount, "line")} · {formatBytes(section.bytes)}
            </span>
            {showLineNumbers ? <span>Line numbers appear in the analysis preview.</span> : null}
            {invalid ? <span className="text-danger">Add log content before analyzing.</span> : null}
            <span className="ml-auto hidden sm:inline">Text only · never executed</span>
          </div>
        </div>
      ) : null}
    </section>
  );
}
