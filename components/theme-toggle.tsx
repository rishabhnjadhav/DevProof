"use client";

import { Moon, Sun } from "lucide-react";
import { useDevProof } from "@/components/providers";
import { Button } from "@/components/ui/button";

export function ThemeToggle() {
  const { setTheme } = useDevProof();

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Toggle color theme"
      title="Toggle color theme"
      onClick={() => {
        const isDark = document.documentElement.classList.contains("dark");
        setTheme(isDark ? "light" : "dark");
      }}
    >
      <Moon className="size-4 dark:hidden" aria-hidden />
      <Sun className="hidden size-4 dark:block" aria-hidden />
    </Button>
  );
}
