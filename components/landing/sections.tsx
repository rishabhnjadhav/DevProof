import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  Download,
  FileCode2,
  FileJson2,
  FileText,
  Fingerprint,
  KeyRound,
  Lock,
  ScanSearch,
  Share2,
  ShieldCheck,
  Sparkles,
  Terminal,
  UserX,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function TrustRow() {
  const items = [
    { icon: Lock, label: "Processed locally" },
    { icon: FileText, label: "Markdown · JSON · HTML" },
    { icon: UserX, label: "No account required" },
  ];
  return (
    <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2.5">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5 text-[11px] text-subtle">
          <item.icon className="size-3.5" aria-hidden />
          {item.label}
        </span>
      ))}
    </div>
  );
}

const WORKFLOW = [
  {
    number: "01",
    icon: Terminal,
    title: "Paste or drop logs",
    description: "Terminal output, stack traces, app errors, or .log and .txt files. Multiple sections are fine.",
  },
  {
    number: "02",
    icon: ScanSearch,
    title: "Extract the signal",
    description: "Errors, exception types, stack frames, file references, timestamps, warnings, and repeated errors.",
  },
  {
    number: "03",
    icon: Fingerprint,
    title: "Review secrets",
    description: "Detected values are listed with their location. Redact by default, restore false positives, add patterns.",
  },
  {
    number: "04",
    icon: FileCode2,
    title: "Build the report",
    description: "An editable, structured draft with a factual summary. Missing fields stay clearly marked.",
  },
  {
    number: "05",
    icon: Download,
    title: "Export or share",
    description: "Download Markdown, JSON, or standalone HTML. Publish a sanitized copy only when you choose.",
  },
];

export function WorkflowSection() {
  return (
    <section id="how-it-works" className="border-b border-border">
      <div className="mx-auto max-w-[1240px] px-5 py-20 lg:py-24">
        <div className="max-w-2xl">
          <p className="mono-label">The workflow</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.035em] sm:text-[2.35rem] sm:leading-[1.12]">
            From terminal noise to a report a maintainer can act on.
          </h2>
          <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted">
            Every step is visible and editable. DevProof extracts what is in the logs and clearly marks what is
            missing — it does not guess at a root cause.
          </p>
        </div>

        <div className="mt-12 grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-5">
          {WORKFLOW.map((step, index) => (
            <div key={step.number} className="relative bg-surface p-5">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] tracking-[0.08em] text-subtle">{step.number}</span>
                <step.icon className="size-4 text-muted" aria-hidden />
              </div>
              <h3 className="mt-8 text-sm font-semibold tracking-[-0.01em] text-foreground">{step.title}</h3>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">{step.description}</p>
              {index < WORKFLOW.length - 1 ? (
                <ArrowRight
                  className="absolute -right-2.5 top-1/2 z-10 hidden size-4 -translate-y-1/2 rounded-full border border-border bg-surface p-0.5 text-subtle md:block"
                  aria-hidden
                />
              ) : null}
            </div>
          ))}
        </div>

        <p className="mt-4 text-[11px] text-subtle">
          The original logs are preserved. Extracted findings link back to their section and line number.
        </p>
      </div>
    </section>
  );
}

const FEATURES = [
  {
    icon: ScanSearch,
    title: "Structured extraction",
    description:
      "Recognizes common JavaScript, Python, Java, .NET, Go, and Ruby stack formats, plus timestamps, warnings, file paths, and repeated errors.",
    footer: (
      <div className="flex flex-wrap gap-1.5">
        {["TypeError", "pricing.ts:84", "4× repeated", "WARN"].map((chip) => (
          <span key={chip} className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted">
            {chip}
          </span>
        ))}
      </div>
    ),
  },
  {
    icon: KeyRound,
    title: "Redaction you control",
    description:
      "Detects API keys, bearer tokens, passwords, private keys, connection strings, cloud credentials, and optionally email addresses.",
    footer: (
      <div className="space-y-1 font-mono text-[10px] text-muted">
        <p className="flex items-center gap-1.5">
          <span className="size-1 rounded-full bg-danger" aria-hidden /> AKIA••••••••3XQ
        </p>
        <p className="flex items-center gap-1.5">
          <span className="size-1 rounded-full bg-warning" aria-hidden /> [REDACTED:DB_PASSWORD]
        </p>
      </div>
    ),
  },
  {
    icon: Download,
    title: "Exports that travel",
    description:
      "Markdown for GitHub, Jira, or Linear. JSON for tooling. A standalone HTML report that is readable without DevProof and safe to archive.",
    footer: (
      <div className="flex flex-wrap gap-1.5">
        {[
          { icon: FileText, label: "report.md" },
          { icon: FileJson2, label: "report.json" },
          { icon: FileCode2, label: "report.html" },
        ].map((file) => (
          <span
            key={file.label}
            className="inline-flex items-center gap-1 rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-muted"
          >
            <file.icon className="size-2.5" aria-hidden />
            {file.label}
          </span>
        ))}
      </div>
    ),
  },
  {
    icon: Share2,
    title: "Sharing on your terms",
    description:
      "Nothing is published automatically. Publishing sends a sanitized copy, the server re-scans it, and you get an unguessable URL plus a deletion key.",
    footer: (
      <div className="flex items-center gap-1.5 text-[11px] text-muted">
        <Lock className="size-3" aria-hidden />
        Sanitized copy only · 30-day default retention
      </div>
    ),
  },
];

export function FeatureGrid() {
  return (
    <section className="border-b border-border">
      <div className="mx-auto max-w-[1240px] px-5 py-20 lg:py-24">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
          <div className="max-w-2xl">
            <p className="mono-label">Built for the handoff</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-[-0.035em] sm:text-[2.35rem]">
              The details that make a report useful.
            </h2>
          </div>
          <p className="max-w-xs text-xs leading-relaxed text-muted">
            No dashboards to configure. No account to create. The workspace is the product.
          </p>
        </div>

        <div className="mt-10 grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-2">
          {FEATURES.map((feature) => (
            <article key={feature.title} className="flex flex-col bg-surface p-6">
              <div className="grid size-8 place-items-center rounded-md border border-border bg-surface-2 text-muted">
                <feature.icon className="size-4" aria-hidden />
              </div>
              <h3 className="mt-4 text-sm font-semibold tracking-[-0.01em] text-foreground">{feature.title}</h3>
              <p className="mt-2 text-xs leading-relaxed text-muted">{feature.description}</p>
              <div className="mt-5 border-t border-border pt-4">{feature.footer}</div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

export function PrivacySection() {
  return (
    <section id="privacy" className="border-b border-border">
      <div className="mx-auto max-w-[1240px] px-5 py-20 lg:py-24">
        <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
          <div>
            <p className="mono-label">Privacy model</p>
            <h2 className="mt-3 text-3xl font-semibold tracking-[-0.035em] sm:text-[2.35rem]">
              Your logs stay yours until you say otherwise.
            </h2>
            <p className="mt-4 text-sm leading-relaxed text-muted">
              DevProof is designed around a simple default: process in the browser, upload nothing, publish nothing
              unless you explicitly choose to.
            </p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Badge variant="outline" mono>
                No telemetry
              </Badge>
              <Badge variant="outline" mono>
                No account
              </Badge>
              <Badge variant="outline" mono>
                No auto-upload
              </Badge>
            </div>
            <Link href="/settings" className="mt-6 inline-flex">
              <Button variant="secondary" size="sm">
                Review redaction settings
                <ArrowUpRight className="size-3.5" aria-hidden />
              </Button>
            </Link>
          </div>

          <div className="grid overflow-hidden rounded-xl border border-border sm:grid-cols-2">
            <div className="bg-surface p-5">
              <div className="flex items-center gap-2">
                <span className="grid size-6 place-items-center rounded-md bg-success-soft text-success">
                  <ShieldCheck className="size-3.5" aria-hidden />
                </span>
                <h3 className="text-xs font-semibold text-foreground">Stays in this browser</h3>
              </div>
              <ul className="mt-4 space-y-2.5">
                {[
                  "Pasted logs and uploaded files",
                  "Extracted errors, frames, and timestamps",
                  "Secret review decisions and custom patterns",
                  "Report drafts and generated exports",
                  "Published-report deletion keys",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                    <Check className="mt-0.5 size-3 shrink-0 text-success" aria-hidden />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="border-t border-border bg-surface-2/50 p-5 sm:border-l sm:border-t-0">
              <div className="flex items-center gap-2">
                <span className="grid size-6 place-items-center rounded-md bg-accent-soft text-accent">
                  <Share2 className="size-3.5" aria-hidden />
                </span>
                <h3 className="text-xs font-semibold text-foreground">Leaves only when you publish</h3>
              </div>
              <ul className="mt-4 space-y-2.5">
                {[
                  "The sanitized report and selected redacted logs",
                  "Re-scanned server-side before storage",
                  "Stored for 30 days by default",
                  "Deletable with the key shown at publish time",
                  "No original unredacted logs",
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
                    <ArrowRight className="mt-0.5 size-3 shrink-0 text-subtle" aria-hidden />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            <div className="border-t border-border bg-surface px-5 py-3.5 sm:col-span-2">
              <p className="text-[11px] leading-relaxed text-subtle">
                Secret detection is best-effort, not a guarantee. Review every detection before exporting or
                publishing. Shared reports are served from this deployment; there are no third-party analytics.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const FAQS = [
  {
    question: "Do I need an account to use DevProof?",
    answer:
      "No. The workspace, analysis, redaction review, report editor, and all three exports work without an account. Accounts and team features are intentionally out of scope.",
  },
  {
    question: "Are my logs uploaded?",
    answer:
      "Not by default. Logs are analyzed and redacted in your browser. A report only leaves the browser when you explicitly publish it, and then only the sanitized report and the log sections you selected are sent.",
  },
  {
    question: "Is secret detection perfect?",
    answer:
      "No. DevProof uses pattern matching and heuristics for common credentials. It can miss unusual formats and can flag false positives. Every detection is reviewable, and the server re-scans anything you publish — but you should still review the final report.",
  },
  {
    question: "What happens to a shared report?",
    answer:
      "A sanitized copy is stored on this deployment with an unguessable identifier for 30 days by default. The publish response includes a deletion key; keep it if you may need to remove the report early. The shared page never receives your original logs.",
  },
  {
    question: "Which files can I upload?",
    answer:
      "Text-based logs such as .log, .txt, .out, .err, .json, .ndjson, .yaml, .xml, .csv, and common source-adjacent text files. Files are read as text in the browser and never executed. The default limit is 2 MB per file and 8 MB total, adjustable in Settings.",
  },
  {
    question: "Can I edit the generated report?",
    answer:
      "Yes. Every section is editable: title, summary, category, error message, stack trace, reproduction steps, expected and actual behavior, environment details, notes, and which log sections to include.",
  },
];

export function FaqSection() {
  return (
    <section id="faq" className="border-b border-border">
      <div className="mx-auto max-w-[900px] px-5 py-20 lg:py-24">
        <div className="text-center">
          <p className="mono-label">Questions</p>
          <h2 className="mt-3 text-3xl font-semibold tracking-[-0.035em]">A few honest answers.</h2>
        </div>
        <div className="mt-10 divide-y divide-border rounded-xl border border-border bg-surface">
          {FAQS.map((item) => (
            <details key={item.question} className="group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-medium text-foreground">
                {item.question}
                <ChevronDown
                  className="size-4 shrink-0 text-subtle transition-transform group-open:rotate-180"
                  aria-hidden
                />
              </summary>
              <p className="mt-3 max-w-2xl text-xs leading-relaxed text-muted">{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function FinalCta() {
  return (
    <section>
      <div className="mx-auto max-w-[1240px] px-5 py-20 lg:py-24">
        <div className="relative overflow-hidden rounded-xl border border-border bg-surface px-6 py-12 text-center sm:px-12">
          <div className="bg-dots pointer-events-none absolute inset-0 opacity-60" aria-hidden />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-subtle">
              <Sparkles className="size-3" aria-hidden />
              Ready when the build breaks
            </span>
            <h2 className="mx-auto mt-5 max-w-2xl text-3xl font-semibold tracking-[-0.04em] sm:text-[2.6rem] sm:leading-[1.1]">
              Your next bug report can start with a paste.
            </h2>
            <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-muted">
              Paste the failure, review what DevProof found, and leave with a report that respects the reader and
              the secrets in your logs.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
              <Link href="/workspace">
                <Button size="lg">
                  Start with a log
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              </Link>
              <Link href="/#how-it-works">
                <Button variant="secondary" size="lg">
                  See the workflow
                </Button>
              </Link>
            </div>
            <p className="mt-5 inline-flex items-center gap-1.5 text-[11px] text-subtle">
              <CircleAlert className="size-3" aria-hidden />
              No account, no install, no telemetry.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

export function HeroCopy() {
  return (
    <div className="animate-in-slow">
      <div className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-2.5 py-1 shadow-sm">
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
          <span className="relative inline-flex size-1.5 rounded-full bg-accent" />
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
          Local-first · no account required
        </span>
      </div>
      <h1 className="mt-6 max-w-[13ch] text-[clamp(2.65rem,5.6vw,4.35rem)] font-semibold leading-[1.02] tracking-[-0.05em] text-foreground">
        Turn raw logs into{" "}
        <span className="relative whitespace-nowrap">
          bug reports
          <span className="absolute inset-x-0 -bottom-1 h-px bg-accent/50" aria-hidden />
        </span>{" "}
        worth reading.
      </h1>
      <p className="mt-6 max-w-[34rem] text-[15px] leading-[1.75] text-muted">
        Paste terminal output, stack traces, or error files. DevProof extracts the signal, helps you redact
        secrets, and builds a structured report you can export or share — all in the browser.
      </p>
      <div className="mt-7 flex flex-wrap items-center gap-2.5">
        <Link href="/workspace">
          <Button size="lg">
            Start with a log
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </Link>
        <Link href="#how-it-works">
          <Button variant="secondary" size="lg">
            See how it works
          </Button>
        </Link>
      </div>
      <TrustRow />
    </div>
  );
}

export function SectionDivider() {
  return <div className={cn("border-b border-border")} />;
}
