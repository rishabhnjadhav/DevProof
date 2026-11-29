"use client";

import { useMemo, useState } from "react";
import {
  Download,
  Eye,
  FileCode2,
  FileJson2,
  FileText,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { useToast } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import {
  buildExport,
  EXPORT_FORMATS,
  type ExportFormat,
  type ExportInput,
} from "@/lib/export";
import type { RedactionPreferences } from "@/lib/types";
import { downloadTextFile, toErrorMessage } from "@/lib/utils";

const FORMAT_ICONS = {
  markdown: FileText,
  json: FileJson2,
  html: FileCode2,
} satisfies Record<ExportFormat, typeof FileText>;

export function ExportPanel({
  input,
  preferences,
  missingRequired,
}: {
  input: ExportInput | null;
  preferences: RedactionPreferences;
  missingRequired: number;
}) {
  const { toast } = useToast();
  const [preview, setPreview] = useState<string | null>(null);
  const markdown = useMemo(() => {
    if (!input) return "";
    try {
      return buildExport("markdown", input, preferences).content;
    } catch {
      return "";
    }
  }, [input, preferences]);

  const handleExport = (format: ExportFormat) => {
    if (!input) return;
    try {
      const result = buildExport(format, input, preferences);
      downloadTextFile(result.filename, result.content, result.mimeType);
      toast({
        title: `Downloaded ${result.filename}`,
        description: "The file was generated locally from the current report.",
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Export failed",
        description: toErrorMessage(error, "The report could not be generated."),
        variant: "error",
      });
    }
  };

  const openPreview = () => {
    if (!input) return;
    try {
      setPreview(buildExport("markdown", input, preferences).content);
    } catch (error) {
      toast({
        title: "Preview failed",
        description: toErrorMessage(error, "The preview could not be generated."),
        variant: "error",
      });
    }
  };

  return (
    <div className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Download className="size-3.5 text-accent" aria-hidden />
          <h2 className="text-xs font-semibold text-foreground">Export</h2>
        </div>
        <Button variant="ghost" size="xs" onClick={openPreview} disabled={!input}>
          <Eye className="size-3" aria-hidden />
          Preview
        </Button>
      </div>

      <div className="space-y-2 p-4">
        {EXPORT_FORMATS.map((format) => {
          const Icon = FORMAT_ICONS[format.id];
          return (
            <button
              key={format.id}
              type="button"
              onClick={() => handleExport(format.id)}
              disabled={!input}
              className="flex w-full items-start gap-2.5 rounded-md border border-border bg-surface px-3 py-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded border border-border bg-surface-2 text-muted">
                <Icon className="size-3.5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="text-[11px] font-medium text-foreground">{format.label}</span>
                  <span className="font-mono text-[8.5px] uppercase tracking-[0.06em] text-subtle">
                    .{format.extension}
                  </span>
                </span>
                <span className="mt-0.5 block text-[9.5px] leading-relaxed text-subtle">{format.description}</span>
              </span>
              <Download className="mt-1 size-3 shrink-0 text-subtle" aria-hidden />
            </button>
          );
        })}

        {missingRequired > 0 ? (
          <p className="flex items-start gap-1.5 rounded-md border border-warning/20 bg-warning-soft px-2.5 py-2 text-[9.5px] leading-relaxed text-warning">
            <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
            {missingRequired === 1
              ? "One required field is missing."
              : `${missingRequired} required fields are missing.`}{" "}
            The export will mark them clearly.
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-2 border-t border-border pt-2">
          <span className="inline-flex items-center gap-1 text-[9px] text-subtle">
            <ShieldCheck className="size-3" aria-hidden />
            Generated in this browser
          </span>
          <CopyButton
            value={markdown}
            label="Copy Markdown"
            size="xs"
            variant="ghost"
            toastTitle="Markdown copied"
          />
        </div>
      </div>

      <Dialog
        open={preview !== null}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
        title="Markdown preview"
        description="This is the exact content of the downloadable Markdown export, after field redaction."
        size="lg"
        footer={
          <>
            <CopyButton value={preview ?? ""} label="Copy Markdown" size="sm" variant="secondary" toastTitle="Markdown copied" />
            <Button
              size="sm"
              onClick={() => {
                if (!input) return;
                try {
                  const result = buildExport("markdown", input, preferences);
                  downloadTextFile(result.filename, result.content, result.mimeType);
                  toast({ title: `Downloaded ${result.filename}`, variant: "success" });
                } catch (error) {
                  toast({ title: "Export failed", description: toErrorMessage(error), variant: "error" });
                }
              }}
            >
              <Download className="size-3.5" aria-hidden />
              Download .md
            </Button>
          </>
        }
      >
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface-2 p-3 font-mono text-[10.5px] leading-relaxed text-muted">
          {preview}
        </pre>
      </Dialog>
    </div>
  );
}
