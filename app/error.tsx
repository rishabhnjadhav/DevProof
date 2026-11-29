"use client";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Error — DevProof",
  description: "Something went wrong on the server.",
};

export default function ErrorPage({ error }: { error: Error }) {
  const message = error?.message ?? "An unexpected error occurred.";
  const stack = error?.stack ?? "";

  return (
    <div className="mx-auto max-w-md px-4 py-12 text-center">
      <div className="grid size-16 place-items-center rounded-xl border border-border bg-surface-2 text-muted mb-6" aria-hidden />
      <h2 className="text-3xl font-semibold tracking-[-0.04em]">Error</h2>
      <p className="mt-6 text-[11px] leading-relaxed text-muted">
        Something went wrong. {message}
      </p>
      {!stack && (
        <p className="mt-4 text-[10px] text-subtle">If this problem persists, try returning to the <a href="/workspace" className="text-accent hover:underline">workspace</a>.</p>
      )}
    </div>
  );
}
