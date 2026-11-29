import { cn } from "@/lib/utils";

export function Logo({ className, markOnly = false }: { className?: string; markOnly?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <span className="relative grid size-7 place-items-center rounded-[7px] border border-border bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.05)]">
        <svg viewBox="0 0 20 20" fill="none" className="size-[17px]" aria-hidden>
          <path
            d="M5.25 2.75h6.1l3.4 3.4v11.1H5.25z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinejoin="round"
            className="text-accent"
          />
          <path
            d="M11.25 2.85v3.4h3.4"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinejoin="round"
            className="text-accent"
          />
          <path
            d="m7.5 11.8 1.9 1.9 3.6-3.8"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-accent"
          />
        </svg>
      </span>
      {!markOnly ? (
        <span className="text-[15px] font-semibold tracking-[-0.025em] text-foreground">
          Dev<span className="font-normal text-muted">Proof</span>
        </span>
      ) : null}
    </span>
  );
}
