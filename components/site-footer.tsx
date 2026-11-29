import Link from "next/link";
import { Logo } from "@/components/logo";

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-8 px-5 py-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="max-w-sm">
          <Logo />
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Turn raw logs into structured bug reports. Logs are processed in your browser; publishing is always
            explicit.
          </p>
          <p className="mt-3 text-[11px] text-subtle">No account · No telemetry · No automatic uploads</p>
        </div>
        <div className="flex flex-wrap gap-x-12 gap-y-6 text-sm">
          <div className="space-y-2.5">
            <p className="mono-label">Product</p>
            <Link href="/workspace" className="block text-xs text-muted transition-colors hover:text-foreground">
              Workspace
            </Link>
            <Link href="/report" className="block text-xs text-muted transition-colors hover:text-foreground">
              Report editor
            </Link>
            <Link href="/settings" className="block text-xs text-muted transition-colors hover:text-foreground">
              Settings
            </Link>
          </div>
          <div className="space-y-2.5">
            <p className="mono-label">Read</p>
            <Link href="/#how-it-works" className="block text-xs text-muted transition-colors hover:text-foreground">
              How it works
            </Link>
            <Link href="/#privacy" className="block text-xs text-muted transition-colors hover:text-foreground">
              Privacy model
            </Link>
            <Link href="/#faq" className="block text-xs text-muted transition-colors hover:text-foreground">
              FAQ
            </Link>
          </div>
        </div>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-2 px-5 py-4 text-[11px] text-subtle sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} DevProof. Built as a browser-first developer tool.</p>
          <p>Secret detection is best-effort. Always review a report before sharing it.</p>
        </div>
      </div>
    </footer>
  );
}
