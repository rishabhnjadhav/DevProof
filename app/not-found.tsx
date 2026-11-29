import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "404 — Not found",
  description: "The page you are looking for does not exist.",
};

export default function NotFoundPage() {
  return (
    <div className="mx-auto max-w-md px-4 py-12 text-center">
      <div className="grid size-16 place-items-center rounded-xl border border-border bg-surface-2 text-muted mb-6" aria-hidden />
      <h2 className="text-3xl font-semibold tracking-[-0.04em]">404</h2>
      <p className="mt-6 text-[11px] leading-relaxed text-muted">
        The page you are looking for does not exist.
      </p>
      <Link href="/" className="mt-8 inline-flex text-[10px] text-accent hover:underline">
        Go to DevProof homepage
      </Link>
    </div>
  );
}
