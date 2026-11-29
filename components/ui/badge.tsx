import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

type BadgeVariant = "neutral" | "accent" | "success" | "warning" | "danger" | "outline";

const VARIANTS: Record<BadgeVariant, string> = {
  neutral: "border-border bg-surface-2 text-muted",
  accent: "border-accent/20 bg-accent-soft text-accent",
  success: "border-success/20 bg-success-soft text-success",
  warning: "border-warning/20 bg-warning-soft text-warning",
  danger: "border-danger/20 bg-danger-soft text-danger",
  outline: "border-border bg-transparent text-muted",
};

export interface BadgeProps extends ComponentProps<"span"> {
  variant?: BadgeVariant;
  mono?: boolean;
}

export function Badge({ className, variant = "neutral", mono, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-5",
        mono && "font-mono text-[10px] uppercase tracking-[0.06em]",
        VARIANTS[variant],
        className,
      )}
      {...props}
    />
  );
}
