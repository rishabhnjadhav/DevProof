"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  Share2,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useToast } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/input";
import { addShare, loadShares, removeShareRecord } from "@/lib/storage/preferences";
import type {
  CustomPattern,
  RedactionSummary,
  ReportDraft,
  ShareRecord,
  ShareResponse,
} from "@/lib/types";
import { formatDate, pluralize, relativeTime, toErrorMessage } from "@/lib/utils";

type SharingStatus = "checking" | "enabled" | "disabled" | "unavailable";

interface ErrorBody {
  error?: {
    message?: string;
    details?: string[];
  };
}

export function SharePanel({
  report,
  logs,
  redactionSummary,
  customPatterns,
}: {
  report: ReportDraft | null;
  logs: { name: string; content: string; redactions: number }[];
  redactionSummary: RedactionSummary;
  customPatterns: CustomPattern[];
}) {
  const { toast } = useToast();
  const [status, setStatus] = useState<SharingStatus>("checking");
  const [shares, setShares] = useState<ShareRecord[]>([]);
  const [acknowledged, setAcknowledged] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [latest, setLatest] = useState<ShareRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ShareRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setShares(loadShares());
    const controller = new AbortController();
    fetch("/api/health", { cache: "no-store", signal: controller.signal })
      .then((response) => response.json())
      .then((data: unknown) => {
        if (controller.signal.aborted) return;
        if (data && typeof data === "object" && "sharing" in data) {
          setStatus((data as { sharing?: boolean }).sharing ? "enabled" : "disabled");
        } else {
          setStatus("unavailable");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus("unavailable");
      });
    return () => controller.abort();
  }, []);

  const titleMissing = !report?.title.trim();
  const logIssue = Boolean(report?.includeLogs && logs.length === 0);
  const canPublish =
    Boolean(report) &&
    !titleMissing &&
    !logIssue &&
    acknowledged &&
    status !== "disabled" &&
    !publishing;

  const publish = async () => {
    if (!report || !canPublish) return;
    setPublishing(true);
    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          report,
          logs,
          redactionSummary,
          customPatterns,
        }),
      });
      const data: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const body = data as ErrorBody | null;
        const details = body?.error?.details?.slice(0, 3).join(" ");
        toast({
          title: "Report was not published",
          description:
            [body?.error?.message, details].filter(Boolean).join(" ") ||
            "The server rejected the publish request. Nothing was stored.",
          variant: "error",
        });
        return;
      }

      const payload = data as ShareResponse;
      if (!payload?.id || !payload?.url || !payload?.deleteToken) {
        toast({
          title: "Unexpected publish response",
          description: "The report may not have been stored. Check the server logs before retrying.",
          variant: "error",
        });
        return;
      }

      const record: ShareRecord = {
        id: payload.id,
        url: payload.url,
        title: report.title,
        createdAt: payload.createdAt,
        expiresAt: payload.expiresAt,
        deleteToken: payload.deleteToken,
      };
      setShares(addShare(record));
      setLatest(record);
      setAcknowledged(false);
      toast({
        title: "Report published",
        description: `Only the sanitized copy was stored. Server re-scan redacted ${payload.serverRedactions} additional value${
          payload.serverRedactions === 1 ? "" : "s"
        }.`,
        variant: "success",
      });
    } catch (error) {
      toast({
        title: "Could not reach the share service",
        description: toErrorMessage(error, "The report was not published. Your local draft is unchanged."),
        variant: "error",
      });
    } finally {
      setPublishing(false);
    }
  };

  const deleteShare = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const response = await fetch(`/api/reports/${encodeURIComponent(pendingDelete.id)}`, {
        method: "DELETE",
        headers: { "x-devproof-delete-token": pendingDelete.deleteToken },
      });
      if (response.ok || response.status === 404) {
        const next = removeShareRecord(pendingDelete.id);
        setShares(next);
        if (latest?.id === pendingDelete.id) setLatest(null);
        toast({
          title: response.status === 404 ? "Report already removed" : "Shared report deleted",
          description:
            response.status === 404
              ? "The server no longer has this report. The local record was removed."
              : "The shared copy is no longer available.",
          variant: "success",
        });
        setPendingDelete(null);
      } else {
        const data = (await response.json().catch(() => null)) as ErrorBody | null;
        toast({
          title: "Could not delete the report",
          description: data?.error?.message ?? "The deletion key may be invalid or the service is unavailable.",
          variant: "error",
        });
      }
    } catch (error) {
      toast({
        title: "Could not reach the share service",
        description: toErrorMessage(error, "The report was not deleted."),
        variant: "error",
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
        <div className="flex items-center gap-2">
          <Share2 className="size-3.5 text-accent" aria-hidden />
          <h2 className="text-xs font-semibold text-foreground">Share</h2>
        </div>
        {status === "checking" ? (
          <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
            checking
          </Badge>
        ) : status === "enabled" ? (
          <Badge variant="success" className="px-1.5 py-0 text-[10px]">
            available
          </Badge>
        ) : status === "disabled" ? (
          <Badge variant="warning" className="px-1.5 py-0 text-[10px]">
            disabled
          </Badge>
        ) : (
          <Badge variant="danger" className="px-1.5 py-0 text-[10px]">
            unavailable
          </Badge>
        )}
      </div>

      <div className="space-y-3 p-4">
        {status === "checking" ? (
          <p className="flex items-center gap-2 text-[11px] text-muted" aria-live="polite">
            <Loader2 className="size-3 animate-spin text-accent" aria-hidden />
            Checking sharing availability…
          </p>
        ) : null}

        {status === "disabled" ? (
          <div className="rounded-md border border-warning/25 bg-warning-soft px-2.5 py-2">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-warning">
              <TriangleAlert className="size-3" aria-hidden />
              Sharing is disabled on this deployment.
            </p>
            <p className="mt-1 text-[10px] leading-relaxed text-warning/90">
              Local exports still work. No URL is created and nothing is uploaded.
            </p>
          </div>
        ) : null}

        {status === "unavailable" ? (
          <div className="rounded-md border border-danger/20 bg-danger-soft px-2.5 py-2">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-danger">
              <TriangleAlert className="size-3" aria-hidden />
              The share service could not be reached.
            </p>
            <p className="mt-1 text-[10px] leading-relaxed text-danger/90">
              Publishing may fail. Your local report and exports are unaffected.
            </p>
          </div>
        ) : null}

        {status !== "disabled" ? (
          <>
            <p className="text-[11px] leading-relaxed text-muted">
              Publishing stores a sanitized copy on this deployment for 30 days. Nothing is sent until you confirm,
              and the server re-scans every field before storage.
            </p>

            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-surface-2/40 px-2.5 py-2">
              <Checkbox
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
                className="mt-0.5"
                disabled={publishing || !report}
              />
              <span className="text-[11px] leading-relaxed text-muted">
                I reviewed the report and the redacted logs, and I want to publish a sanitized copy.
              </span>
            </label>

            {titleMissing ? (
              <p className="text-[10px] leading-relaxed text-warning">Add a bug title before publishing.</p>
            ) : null}
            {logIssue ? (
              <p className="text-[10px] leading-relaxed text-warning">
                Select at least one log section, or turn off log inclusion, before publishing.
              </p>
            ) : null}

            <div className="flex items-center justify-between gap-2 text-[10px] text-subtle">
              <span>{pluralize(logs.length, "redacted log section")}</span>
              <span>{pluralize(redactionSummary.redacted, "redaction")}</span>
            </div>

            <Button className="w-full" size="sm" onClick={publish} disabled={!canPublish}>
              {publishing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Share2 className="size-3.5" aria-hidden />}
              {publishing ? "Publishing…" : "Publish sanitized report"}
            </Button>

            <p className="flex items-start gap-1.5 text-[10px] leading-relaxed text-subtle">
              <Lock className="mt-0.5 size-3 shrink-0" aria-hidden />
              No account is required. The shared page is unlisted, not indexed, and expires automatically.
            </p>
          </>
        ) : null}

        {latest ? (
          <div className="rounded-md border border-success/25 bg-success-soft/60 p-2.5">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-success">
              <CheckCircle2 className="size-3" aria-hidden />
              Published just now
            </p>
            <div className="mt-2 space-y-1.5">
              <div>
                <p className="mono-label mb-1">Share URL</p>
                <code className="block break-all rounded border border-border bg-surface px-1.5 py-1 font-mono text-[10px] text-foreground">
                  {latest.url}
                </code>
              </div>
              <div>
                <p className="mono-label mb-1">Deletion key</p>
                <code className="block break-all rounded border border-border bg-surface px-1.5 py-1 font-mono text-[10px] text-muted">
                  {latest.deleteToken}
                </code>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <CopyButton value={latest.url} label="Copy URL" size="xs" variant="secondary" toastTitle="Share URL copied" />
                <CopyButton
                  value={latest.deleteToken}
                  label="Copy key"
                  size="xs"
                  variant="secondary"
                  toastTitle="Deletion key copied"
                />
                <a
                  href={latest.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium text-accent hover:bg-surface-2"
                >
                  Open
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              </div>
              <p className="text-[10px] leading-relaxed text-warning">
                Copy the deletion key now. It is stored only in this browser and is never shown on the shared page.
              </p>
              <p className="text-[10px] text-subtle">
                Expires {formatDate(latest.expiresAt)} · {relativeTime(latest.createdAt)}
              </p>
            </div>
          </div>
        ) : null}

        <div className="border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <p className="mono-label">Published from this browser</p>
            <span className="font-mono text-[10px] tabular-nums text-subtle">{shares.length}</span>
          </div>
          {shares.length === 0 ? (
            <p className="mt-2 text-[10px] leading-relaxed text-subtle">
              No reports published from this browser. Deletion keys appear here after you publish.
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {shares.slice(0, 5).map((share) => {
                const expired = new Date(share.expiresAt).getTime() <= Date.now();
                return (
                  <li key={share.id} className="rounded-md border border-border bg-surface-2/30 px-2 py-1.5">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-medium text-foreground" title={share.title}>
                          {share.title || "Untitled report"}
                        </p>
                        <p className="mt-0.5 text-[10px] text-subtle">
                          {relativeTime(share.createdAt)} · expires {formatDate(share.expiresAt)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {expired ? (
                          <Badge variant="outline" className="px-1 py-0 text-[10px]">
                            expired
                          </Badge>
                        ) : null}
                        <a
                          href={share.url}
                          target="_blank"
                          rel="noreferrer"
                          className="grid size-6 place-items-center rounded text-subtle transition-colors hover:bg-surface hover:text-foreground"
                          aria-label={`Open shared report ${share.title || share.id}`}
                        >
                          <ExternalLink className="size-3" aria-hidden />
                        </a>
                        <button
                          type="button"
                          onClick={() => setPendingDelete(share)}
                          className="grid size-6 place-items-center rounded text-subtle transition-colors hover:bg-danger-soft hover:text-danger"
                          aria-label={`Delete shared report ${share.title || share.id}`}
                        >
                          <Trash2 className="size-3" aria-hidden />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-2 text-[10px] leading-relaxed text-subtle">
            Deleting removes the server copy immediately. Without a stored deletion key, a report remains until it
            expires.
          </p>
        </div>
      </div>

      <Dialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
        title="Delete this shared report?"
        description={pendingDelete ? pendingDelete.title || "Untitled report" : undefined}
        size="sm"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPendingDelete(null)} disabled={deleting}>
              Cancel
            </Button>
            <Button variant="danger" size="sm" onClick={deleteShare} disabled={deleting}>
              {deleting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Trash2 className="size-3.5" aria-hidden />}
              {deleting ? "Deleting…" : "Delete report"}
            </Button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-muted">
          The shared copy will be removed from the server and the URL will stop working. The local report draft is
          not affected. This cannot be undone.
        </p>
      </Dialog>
    </div>
  );
}
