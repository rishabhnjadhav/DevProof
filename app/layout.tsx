import type { Metadata, Viewport } from "next";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import { DevProofProvider, ToastProvider } from "@/components/providers";

export const metadata: Metadata = {
  title: {
    default: "DevProof — Turn raw logs into bug reports worth reading",
    template: "%s · DevProof",
  },
  description:
    "A local-first workspace that turns messy terminal logs and stack traces into clean, redacted, shareable bug reports. No account required.",
  applicationName: "DevProof",
  category: "developer tools",
  keywords: [
    "bug report generator",
    "stack trace analyzer",
    "log redaction",
    "developer tools",
    "bug report template",
    "secret redaction",
  ],
  robots: {
    index: true,
    follow: true,
  },
  openGraph: {
    type: "website",
    siteName: "DevProof",
    title: "DevProof — Turn raw logs into bug reports worth reading",
    description:
      "Paste logs, review detected secrets, build a structured report, and export Markdown, JSON, or standalone HTML. Local-first and account-free.",
  },
  twitter: {
    card: "summary_large_image",
    title: "DevProof — Turn raw logs into bug reports worth reading",
    description:
      "Paste logs, review detected secrets, build a structured report, and export Markdown, JSON, or standalone HTML.",
  },
  icons: {
    icon: "/icon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f8" },
    { media: "(prefers-color-scheme: dark)", color: "#08090a" },
  ],
};

const themeScript = `(function(){try{var raw=localStorage.getItem('devproof.settings.v1');var theme='system';if(raw){var parsed=JSON.parse(raw);if(parsed&&typeof parsed.theme==='string')theme=parsed.theme;}var dark=theme==='dark'||(theme==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var root=document.documentElement;root.classList.toggle('dark',dark);root.style.colorScheme=dark?'dark':'light';}catch(e){}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-dvh antialiased">
        <a
          href="#main-content"
          className="sr-only z-[200] rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
        >
          Skip to content
        </a>
        <ToastProvider>
          <DevProofProvider>{children}</DevProofProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
