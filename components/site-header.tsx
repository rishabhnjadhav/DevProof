"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { Logo } from "@/components/logo";
import { useDevProof } from "@/components/providers";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV_LINKS = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#privacy", label: "Privacy" },
  { href: "/settings", label: "Settings" },
];

export function SiteHeader() {
  const pathname = usePathname();
  const { draft } = useDevProof();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const isReportPage = pathname.startsWith("/report");
  const ctaHref = isReportPage ? "/workspace" : draft.report ? "/report" : "/workspace";
  const ctaLabel = isReportPage ? "Back to workspace" : draft.report ? "Open report" : "Open workspace";

  return (
    <header className="sticky top-0 z-50 border-b border-border/80 glass">
      <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-6 px-5">
        <Link href="/" aria-label="DevProof home" className="shrink-0">
          <Logo />
        </Link>

        <nav className="hidden items-center gap-1 md:flex" aria-label="Main navigation">
          <Link
            href="/workspace"
            aria-current={pathname.startsWith("/workspace") ? "page" : undefined}
            className={cn(
              "rounded-md px-2.5 py-1.5 text-[13px] transition-colors hover:bg-surface-2 hover:text-foreground",
              pathname.startsWith("/workspace") ? "text-foreground" : "text-muted",
            )}
          >
            Workspace
          </Link>
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={
                link.href.startsWith("/settings") && pathname.startsWith("/settings")
                  ? "page"
                  : undefined
              }
              className="rounded-md px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-surface-2 hover:text-foreground"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          <ThemeToggle />
          <Link href={ctaHref} className="hidden sm:inline-flex">
            <Button variant={isReportPage ? "secondary" : "primary"} size="sm">
              {ctaLabel}
              {!isReportPage && !draft.report ? <ArrowUpRight className="size-3.5" aria-hidden /> : null}
            </Button>
          </Link>
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-navigation"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X className="size-4" aria-hidden /> : <Menu className="size-4" aria-hidden />}
          </Button>
        </div>
      </div>

      {menuOpen ? (
        <div id="mobile-navigation" className="border-t border-border bg-background md:hidden">
          <nav className="mx-auto flex max-w-[1240px] flex-col px-5 py-3" aria-label="Mobile navigation">
            {[{ href: "/workspace", label: "Workspace" }, ...NAV_LINKS].map((link) => (
              <Link
                key={link.href}
                href={link.href}
                aria-current={
                  link.href.startsWith("/workspace") && pathname.startsWith("/workspace")
                    ? "page"
                    : link.href.startsWith("/settings") && pathname.startsWith("/settings")
                      ? "page"
                      : undefined
                }
                className="rounded-md px-2 py-2.5 text-sm text-muted hover:bg-surface-2 hover:text-foreground"
              >
                {link.label}
              </Link>
            ))}
            <Link
              href={ctaHref}
              className="mt-2 inline-flex h-9 items-center justify-center rounded-md bg-accent px-3 text-sm font-medium text-accent-foreground"
            >
              {ctaLabel}
            </Link>
          </nav>
        </div>
      ) : null}
    </header>
  );
}
