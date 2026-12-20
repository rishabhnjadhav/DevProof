/**
 * Records the Phase 5 server share-sanitization corpus.
 *
 * Inputs are the valid share requests from the validation corpus plus
 * edge cases. Outputs are the complete sanitized SharedReportPayload and the
 * server redaction count, with `sharedAt` normalized.
 *
 * To re-record after an intentional change:
 *   DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/share-fixtures.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sanitizeShareRequest } from "@/lib/server/share";
import type { ShareRequest } from "@/lib/validation";
import { normalizeLoneSurrogates } from "./fixture-utils";

const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const VALIDATION_PATH = fileURLToPath(
  new URL("../rust/fixtures/validation-corpus.json", import.meta.url),
);
const FIXTURE_PATH = fileURLToPath(new URL("../rust/fixtures/share-corpus.json", import.meta.url));

const validation = JSON.parse(fs.readFileSync(VALIDATION_PATH, "utf8"));
const validRequests: { name: string; input: ShareRequest }[] = validation.share
  .filter((entry: { expected: { ok: boolean } }) => entry.expected.ok)
  .map((entry: { name: string; expected: { data: ShareRequest } }) => ({
    name: `validation:${entry.name}`,
    input: entry.expected.data,
  }));

const customPattern = {
  id: "custom-1",
  name: "Internal ticket",
  pattern: "DEV-[0-9]{4}",
  flags: "gi",
  enabled: true,
  createdAt: FIXED_NOW,
};

const edgeCases: { name: string; input: ShareRequest }[] = [
  {
    name: "custom-patterns-mixed",
    input: {
      ...structuredClone(validRequests[0].input),
      customPatterns: [
        customPattern,
        { ...customPattern, id: "bad", flags: "z" },
        { ...customPattern, id: "off", enabled: false },
      ],
    },
  },
  {
    name: "control-characters",
    input: {
      ...structuredClone(validRequests[0].input),
      report: {
        ...structuredClone(validRequests[0].input.report),
        title: "Title\u0000with\u0007controls",
        notes: "bidi\u202Eoverride",
      },
      logs: [{ name: "log\u0000name", content: "content\u0001\u2066here", redactions: 0 }],
    },
  },
  {
    name: "logs-excluded",
    input: {
      ...structuredClone(validRequests[0].input),
      report: { ...structuredClone(validRequests[0].input.report), includeLogs: false },
    },
  },
  {
    name: "report-fields-contain-secrets",
    input: {
      ...structuredClone(validRequests[0].input),
      report: {
        ...structuredClone(validRequests[0].input.report),
        title: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
        summary: "user@example.com and AKIAIOSFODNN7EXAMPLE",
        notes: 'password = "hunter2"',
      },
      logs: [
        {
          name: "secret.log",
          content:
            "Authorization: Bearer abcdefghijklmnop\npostgres://app:SupabaseDevPass123@db:5432/x",
          redactions: 0,
        },
      ],
    },
  },
  {
    name: "unicode-logs",
    input: {
      ...structuredClone(validRequests[0].input),
      logs: [
        {
          name: "unicode.log",
          content: "café 🔥 user@example.com\r\n-----BEGIN PRIVATE KEY-----\r\nMIIEvQ\r\n",
          redactions: 0,
        },
      ],
    },
  },
];

const allCases = [...validRequests, ...edgeCases];

function buildCorpus() {
  return allCases.map(({ name, input }) => {
    const result = sanitizeShareRequest(structuredClone(input));
    result.payload.sharedAt = FIXED_NOW;
    return { name, input, expected: result };
  });
}

describe("share corpus", () => {
  it("matches the recorded TypeScript output", () => {
    const serialized = `${JSON.stringify(normalizeLoneSurrogates(buildCorpus()), null, 2)}\n`;
    if (process.env.DEVPROOF_WRITE_FIXTURES === "1") {
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, serialized);
    }
    if (!fs.existsSync(FIXTURE_PATH)) {
      throw new Error(
        `Missing ${FIXTURE_PATH}. Record it with DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/share-fixtures.test.ts`,
      );
    }
    expect(serialized).toBe(fs.readFileSync(FIXTURE_PATH, "utf8"));
  });
});
