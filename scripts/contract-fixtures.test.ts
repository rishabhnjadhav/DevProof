/**
 * Records and verifies the Rust contract fixtures.
 *
 * The fixtures are produced by the real TypeScript implementation, then
 * replayed by `rust/crates/devproof-core/tests/contracts.rs`. This keeps the
 * Rust types honest against the behaviour that already ships.
 *
 * To re-record after an intentional contract change:
 *   DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/contract-fixtures.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { analyzeLogs } from "@/lib/analysis";
import { DEFAULT_SETTINGS } from "@/lib/constants";
import { redactSections } from "@/lib/redact";
import { createReportDraft } from "@/lib/report";
import { getSampleSections } from "@/lib/sample-log";
import { scanSecrets } from "@/lib/secrets";
import type {
  AppSettings,
  DraftState,
  ShareRecord,
  ShareResponse,
  SharedReportPayload,
} from "@/lib/types";

const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const FIXED_EXPIRY = "2026-01-31T00:00:00.000Z";
const FIXTURE_PATH = fileURLToPath(new URL("../rust/fixtures/contracts.json", import.meta.url));

function buildFixtures() {
  const sections = getSampleSections();
  const analysis = analyzeLogs(sections);
  analysis.analyzedAt = FIXED_NOW;

  const scan = scanSecrets(sections, DEFAULT_SETTINGS.redaction);

  const decisions = scan.matches[0] ? { [scan.matches[0].id]: "keep" as const } : {};
  const redaction = redactSections(sections, scan.matches, decisions);

  const report = createReportDraft(analysis, sections, redaction.summary);
  report.createdAt = FIXED_NOW;
  report.updatedAt = FIXED_NOW;

  const sharedReport: SharedReportPayload = {
    version: 1,
    report,
    logs: redaction.sections.map((section) => ({
      name: section.name,
      content: section.content,
      redactions: section.redactions,
    })),
    redactionSummary: redaction.summary,
    sharedAt: FIXED_NOW,
  };

  const settings: AppSettings = structuredClone(DEFAULT_SETTINGS);
  settings.redaction.customPatterns = [
    {
      id: "custom-1",
      name: "Internal ticket",
      pattern: "DEV-[0-9]{4}",
      flags: "gi",
      enabled: true,
      createdAt: FIXED_NOW,
    },
  ];

  const draft: DraftState = {
    sections,
    analysis,
    report,
    decisions,
  };

  const shareRecord: ShareRecord = {
    id: "AbCdEfGhIjKlMnOp",
    url: "https://devproof.example/r/AbCdEfGhIjKlMnOp",
    title: report.title,
    createdAt: FIXED_NOW,
    expiresAt: FIXED_EXPIRY,
    deleteToken: "delete-token-for-tests-only",
  };

  const shareResponse: ShareResponse = {
    id: shareRecord.id,
    url: shareRecord.url,
    deleteToken: shareRecord.deleteToken,
    createdAt: FIXED_NOW,
    expiresAt: FIXED_EXPIRY,
    serverRedactions: 2,
  };

  return { analysis, scan, redaction, report, sharedReport, settings, draft, shareRecord, shareResponse };
}

describe("contract fixtures", () => {
  it("matches the recorded TypeScript contracts", () => {
    const serialized = `${JSON.stringify(buildFixtures(), null, 2)}\n`;
    if (process.env.DEVPROOF_WRITE_FIXTURES === "1") {
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, serialized);
    }
    if (!fs.existsSync(FIXTURE_PATH)) {
      throw new Error(
        `Missing ${FIXTURE_PATH}. Record it with DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/contract-fixtures.test.ts`,
      );
    }
    expect(serialized).toBe(fs.readFileSync(FIXTURE_PATH, "utf8"));
  });
});
