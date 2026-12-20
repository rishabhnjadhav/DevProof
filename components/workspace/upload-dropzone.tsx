"use client";

import { useRef, useState } from "react";
import { FileUp, UploadCloud } from "lucide-react";
import { ACCEPTED_FILE_EXTENSIONS } from "@/lib/constants";
import { cn } from "@/lib/utils";

export function UploadDropzone({
  onFiles,
  disabled,
  maxFileSizeMb,
  maxTotalSizeMb,
  remainingSections,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  maxFileSizeMb: number;
  maxTotalSizeMb: number;
  remainingSections: number;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const descriptionId = "upload-dropzone-description";

  const accept = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onFiles(Array.from(files));
  };

  return (
    <div
      onDragEnter={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) setDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setDragging(false);
        if (disabled) return;
        accept(event.dataTransfer.files);
      }}
      className={cn(
        "rounded-lg border border-dashed border-border bg-surface-2/40 p-4 transition-colors",
        dragging && "border-accent bg-accent-soft/50",
        disabled && "opacity-60",
      )}
    >
      <div className="flex flex-col items-center gap-2 text-center sm:flex-row sm:text-left">
        <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-surface text-muted">
          <UploadCloud className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-foreground">
            {dragging ? "Drop files to add them" : "Drag and drop log files"}
          </p>
          <p id={descriptionId} className="mt-0.5 text-[11px] leading-relaxed text-muted">
            {disabled
              ? "Section limit reached. Remove a section to add more."
              : `${maxFileSizeMb} MB per file · ${maxTotalSizeMb} MB total · ${remainingSections} section${
                  remainingSections === 1 ? "" : "s"
                } remaining`}
          </p>
          <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.06em] text-subtle">
            {ACCEPTED_FILE_EXTENSIONS.slice(0, 8).join(" · ")}
          </p>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-foreground shadow-sm transition-colors hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-50"
          aria-describedby={descriptionId}
        >
          <FileUp className="size-3.5" aria-hidden />
          Browse files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPTED_FILE_EXTENSIONS.join(",")}
          className="sr-only"
          aria-label="Upload log files"
          disabled={disabled}
          onChange={(event) => {
            accept(event.target.files);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}
