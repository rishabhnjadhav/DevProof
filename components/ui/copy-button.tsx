"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useToast } from "@/components/providers";
import { Button, type ButtonProps } from "@/components/ui/button";
import { copyText } from "@/lib/utils";

export function CopyButton({
  value,
  label = "Copy",
  copiedLabel = "Copied",
  toastTitle,
  ...props
}: ButtonProps & {
  value: string;
  label?: string;
  copiedLabel?: string;
  toastTitle?: string;
}) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2_000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      {...props}
      disabled={props.disabled || !value}
      onClick={async (event) => {
        props.onClick?.(event);
        const ok = await copyText(value);
        if (ok) {
          setCopied(true);
          toast({ title: toastTitle ?? "Copied to clipboard", variant: "success" });
        } else {
          toast({ title: "Could not copy", description: "Your browser blocked clipboard access.", variant: "error" });
        }
      }}
    >
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {copied ? copiedLabel : label}
    </Button>
  );
}
