import type { Metadata } from "next";
import { Suspense } from "react";
import { WorkspaceClient } from "@/components/workspace/workspace-client";

export const metadata: Metadata = {
  title: "Workspace",
  description:
    "Paste or upload logs, analyze errors and stack traces, review detected secrets, and build a redacted bug report in your browser.",
};

function WorkspaceFallback() {
  return (
    <div className="mx-auto max-w-[1240px] px-5 py-10" aria-busy="true" aria-label="Loading workspace">
      <div className="h-3 w-24 animate-pulse rounded bg-surface-2" />
      <div className="mt-4 h-9 w-96 max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-3 h-4 w-[32rem] max-w-full animate-pulse rounded bg-surface-2" />
      <div className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          <div className="panel h-64 animate-pulse" />
          <div className="panel h-40 animate-pulse" />
        </div>
        <div className="panel h-72 animate-pulse" />
      </div>
    </div>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense fallback={<WorkspaceFallback />}>
      <WorkspaceClient />
    </Suspense>
  );
}
