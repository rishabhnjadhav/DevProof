"use client";

import Link from "next/link";
import { ArrowUpRight, Fingerprint, ShieldCheck, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { SECRET_CATEGORY_LABELS } from "@/lib/constants";
import type { RedactionSummary, SecretCategory } from "@/lib/types";
import { pluralize } from "@/lib/utils";

export function RedactionPanel({
  summary,
  fieldRedactions,
  scanIssues,
  sectionCount,
}: {
  summary: RedactionSummary;
  fieldRedactions: number;
  scanIssues: string[];
  sectionCount: number;
}) {
  const categories = Object.entries(summary.byCategory).sort((a, b) => b[1] - a[1]);
  const placeholders = summary.placeholders.slice(0, 6);

  return (
    <div className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Fingerprint className="size-3.5 text-accent" aria-hidden />
          <h2 className="text-xs font-semibold text-foreground">Redaction</h2>
        </div>
        <Badge variant={summary.kept > 0 ? "warning" : "success"} className="px-1.5 py-0 text-[10px]">
          {summary.kept > 0 ? `${summary.kept} kept` : "reviewed"}
        </Badge>
      </div>

      <div className="p-4">
        <div className="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border">
          {[
            { label: "Detected", value: summary.detected, tone: "text-foreground" },
            { label: "Redacted", value: summary.redacted, tone: "text-success" },
            { label: "Kept", value: summary.kept, tone: summary.kept > 0 ? "text-warning" : "text-muted" },
          ].map((stat) => (
            <div key={stat.label} className="bg-surface px-2 py-1.5 text-center">
              <p className="text-[10px] uppercase tracking-[0.06em] text-subtle">{stat.label}</p>
              <p className={`mt-0.5 text-sm font-semibold tabular-nums ${stat.tone}`}>{stat.value}</p>
            </div>
          ))}
        </div>

        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          {pluralize(sectionCount, "log section")} scanned. Exports include the sanitized text with placeholders.
          Report fields are re-scanned separately at export and publish time.
        </p>

        {fieldRedactions > 0 ? (
          <p className="mt-2 rounded-md border border-accent/20 bg-accent-soft px-2.5 py-1.5 text-[11px] leading-relaxed text-accent">
            {pluralize(fieldRedactions, "sensitive value")} will also be redacted from report fields.
          </p>
        ) : null}

        {categories.length > 0 ? (
          <div className="mt-3">
            <p className="mono-label mb-1.5">By category</p>
            <div className="flex flex-wrap gap-1">
              {categories.map(([category, count]) => (
                <span
                  key={category}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-1.5 py-0.5 text-[10px] text-muted"
                >
                  {SECRET_CATEGORY_LABELS[category as SecretCategory] ?? category}
                  <span className="tabular-nums text-subtle">{count}</span>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {placeholders.length > 0 ? (
          <div className="mt-3">
            <p className="mono-label mb-1.5">Placeholders</p>
            <ul className="space-y-1">
              {placeholders.map((entry) => (
                <li key={entry.placeholder} className="flex items-center justify-between gap-2 text-[10px]">
                  <code className="truncate rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-accent">
                    {entry.placeholder}
                  </code>
                  <span className="shrink-0 tabular-nums text-subtle">×{entry.count}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {scanIssues.length > 0 ? (
          <div className="mt-3 rounded-md border border-warning/25 bg-warning-soft px-2.5 py-2">
            {scanIssues.map((issue) => (
              <p key={issue} className="flex items-start gap-1.5 text-[10px] leading-relaxed text-warning">
                <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                {issue}
              </p>
            ))}
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Link
            href="/workspace"
            className="inline-flex items-center gap-1 text-[11px] text-accent hover:underline"
          >
            Review detections
            <ArrowUpRight className="size-3" aria-hidden />
          </Link>
          <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-subtle">
            <ShieldCheck className="size-3" aria-hidden />
            best-effort detection
          </span>
        </div>
      </div>
    </div>
  );
}
