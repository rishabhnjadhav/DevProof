import type { Metadata } from "next";
import { Suspense } from "react";
import { ReportClient } from "@/components/report/report-client";

export const metadata: Metadata = {
  title: "Report editor",
  description:
    "Edit your bug report before exporting or sharing: title, summary, category, error message, stack trace, reproduction steps, expected/actual behavior, environment, notes, and log sections.",
};

function ReportFallback() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-10" aria-busy="true" aria-label="Loading report editor">
      <div className="h-3 w-32 animate-pulse rounded bg-surface-2" />
      <div className="mt-4 h-9 w-96 max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-3 h-4 w-[34rem] max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <div className="panel h-72 animate-pulse" />
          <div className="panel h-56 animate-pulse" />
        </div>
        <div className="space-y-3">
          <div className="panel h-48 animate-pulse" />
          <div className="panel h-40 animate-pulse" />
        </div>
      </div>
    </div>
  );
}

export default function ReportPage() {
  return (
    <Suspense fallback={<ReportFallback />}>
      <ReportClient />
    </Suspense>
  );
}
