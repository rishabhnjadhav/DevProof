/**
 * Records the Phase 4 secrets and redaction corpus from the TypeScript engine.
 *
 * To re-record after an intentional change:
 *   DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/secrets-fixtures.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/constants";
import { redactSections, redactText } from "@/lib/redact";
import { scanSecrets, testCustomPattern, validateCustomPattern } from "@/lib/secrets";
import type {
  CustomPattern,
  LogSection,
  RedactionDecision,
  RedactionPreferences,
  SecretMatch,
} from "@/lib/types";
import { byteSize } from "@/lib/utils";

const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const FIXTURE_PATH = fileURLToPath(new URL("../rust/fixtures/secrets-corpus.json", import.meta.url));

function section(id: string, content: string, name = "app.log"): LogSection {
  return { id, name, source: "paste", content, createdAt: FIXED_NOW, bytes: byteSize(content) };
}

function preferences(patch: Partial<RedactionPreferences> = {}): RedactionPreferences {
  return { ...structuredClone(DEFAULT_SETTINGS.redaction), ...patch };
}

const customPattern: CustomPattern = {
  id: "custom-1",
  name: "Internal ticket",
  pattern: "DEV-[0-9]{4}",
  flags: "gi",
  enabled: true,
  createdAt: FIXED_NOW,
};

const forty = "A".repeat(40);
const privateKey = [
  "-----BEGIN RSA PRIVATE KEY-----",
  "MIIEowIBAAKCAQEA7bq9",
  "-----END RSA PRIVATE KEY-----",
].join("\n");

// Credential-shaped values are assembled at runtime so no complete
// credential literal exists in the repository. GitHub push protection flags
// the Slack webhook and Twilio key shapes even when they are synthetic. The
// fixture stores tokens plus this recipe, and the Rust replay expands them.
const TEMPLATES = {
  __SLACK_WEBHOOK__: {
    separator: "/",
    parts: ["https://hooks.slack.com/services", "T00000000", "B00000000", "a".repeat(24)],
  },
  __TWILIO_KEY__: {
    separator: "",
    parts: ["SK", "0123456789abcdef".repeat(2)],
  },
} as const;

function assemble(template: { separator: string; parts: readonly string[] }): string {
  return template.parts.join(template.separator);
}

const slackWebhook = assemble(TEMPLATES.__SLACK_WEBHOOK__);
const twilioKey = assemble(TEMPLATES.__TWILIO_KEY__);
const SECRET_TOKENS: [string, string][] = [
  [slackWebhook, "__SLACK_WEBHOOK__"],
  [twilioKey, "__TWILIO_KEY__"],
];

/** Replace complete credential values with their fixture tokens. */
function tokenize<T>(value: T): T {
  if (typeof value === "string") {
    let output: string = value;
    for (const [secret, token] of SECRET_TOKENS) output = output.split(secret).join(token);
    return output as T;
  }
  if (Array.isArray(value)) return value.map((item) => tokenize(item)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, tokenize(entry)]),
    ) as T;
  }
  return value;
}

const detectorSection = section(
  "detectors",
  [
    privateKey,
    "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE",
    `aws_secret_access_key = ${forty}`,
    `github=${"ghp_" + "a".repeat(36)}`,
    `gitlab=${"glpat-" + "a".repeat(20)}`,
    `npm=${"npm_" + "a".repeat(36)}`,
    `pypi=${"pypi-" + "a".repeat(50)}`,
    `openai=${"sk-proj-" + "a".repeat(20)}`,
    `anthropic=${"sk-ant-" + "a".repeat(20)}`,
    `stripe=${"sk_live_" + "a".repeat(16)}`,
    `google=${"AIza" + "a".repeat(35)}`,
    `slack=${"xoxb-" + "a".repeat(10)}`,
    `slackWebhook=${slackWebhook}`,
    `sendgrid=SG.${"a".repeat(22)}.${"a".repeat(43)}`,
    `jwt=eyJ${"a".repeat(8)}.${"b".repeat(8)}.${"c".repeat(8)}`,
    `Bearer ${"a".repeat(12)}`,
    `Authorization: Basic ${"a".repeat(8)}`,
    `AccountKey=${"a".repeat(20)}`,
    `digitalocean=dop_v1_${"a".repeat(64)}`,
    `heroku=HRKU-${"a".repeat(20)}`,
    `twilio=${twilioKey}`,
    "postgres://app_user:SupabaseDevPass123@db.internal:5432/orders",
    "https://user:urlpassword@example.com/path",
    'password = "hunter2"',
    'api_key = "abcdefghijkl"',
    'key = "abcdefghijklmnopqrstuvwxyz012345"',
    "user@example.com",
  ].join("\n"),
);

const secretScans = [
  { name: "empty-sections", sections: [], preferences: preferences() },
  { name: "empty-content", sections: [section("empty", "")], preferences: preferences() },
  {
    name: "whitespace-only",
    sections: [section("ws", "   \n\t\n")],
    preferences: preferences(),
  },
  { name: "all-detectors", sections: [detectorSection], preferences: preferences() },
  {
    name: "anthropic-shadowed-by-openai",
    sections: [section("anthropic", `sk-ant-${"a".repeat(24)}`)],
    preferences: preferences(),
  },
  {
    name: "aws-secret-quoted-variants",
    sections: [
      section(
        "awsquoted",
        [`aws_secret_access_key = "${forty}"`, `aws_secret_access_key = '${forty}'`].join("\n"),
      ),
    ],
    preferences: preferences(),
  },
  {
    name: "unterminated-key",
    sections: [section("unterminated", "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkq\nsecret=still-here")],
    preferences: preferences(),
  },
  {
    name: "overlapping-bearer-jwt",
    sections: [
      section(
        "overlap",
        `Authorization: Bearer eyJ${"a".repeat(8)}.${"b".repeat(8)}.${"c".repeat(8)}`,
      ),
    ],
    preferences: preferences(),
  },
  {
    name: "preferences-emails-off",
    sections: [section("prefs", "user@example.com\nAKIAIOSFODNN7EXAMPLE")],
    preferences: preferences({ emails: false }),
  },
  {
    name: "preferences-all-off",
    sections: [detectorSection],
    preferences: preferences({
      emails: false,
      passwords: false,
      apiKeys: false,
      bearerTokens: false,
      privateKeys: false,
      connectionStrings: false,
      cloudCredentials: false,
      highEntropy: false,
    }),
  },
  {
    name: "placeholders-are-not-secrets",
    sections: [
      section(
        "placeholders",
        ['password = "changeme"', 'api_key = "${TOKEN}"', "email: example@example.com"].join("\n"),
      ),
    ],
    preferences: preferences(),
  },
  {
    name: "custom-pattern",
    sections: [section("custom", "ticket DEV-1234 and DEV-9999")],
    preferences: preferences({ customPatterns: [customPattern] }),
  },
  {
    name: "custom-pattern-disabled",
    sections: [section("custom", "ticket DEV-1234")],
    preferences: preferences({ customPatterns: [{ ...customPattern, enabled: false }] }),
  },
  {
    name: "custom-pattern-invalid-flags",
    sections: [section("custom", "ticket DEV-1234")],
    preferences: preferences({ customPatterns: [{ ...customPattern, flags: "z" }] }),
  },
  {
    name: "unicode-multiline",
    sections: [
      section(
        "unicode",
        [
          "café 🔥 user@example.com",
          "password = \"pässwörd\"",
          "-----BEGIN PRIVATE KEY-----",
          "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC",
          "-----END PRIVATE KEY-----",
          "postgres://üser:päss@db.internal:5432/orders",
        ].join("\r\n"),
      ),
    ],
    preferences: preferences(),
  },
  {
    name: "malformed-lines",
    sections: [
      section(
        "malformed",
        ["\u0000binary\u0001", "x".repeat(5_000), "= : :: @@@", "-----BEGIN PRIVATE KEY-----"].join("\n"),
      ),
    ],
    preferences: preferences(),
  },
  {
    name: "duplicate-sections",
    sections: [
      section("dup", "user@example.com"),
      section("dup", "user@example.com"),
    ],
    preferences: preferences(),
  },
  {
    name: "per-pattern-limit",
    sections: [section("many", Array.from({ length: 605 }, (_, index) => `user${index}@example.com`).join("\n"))],
    preferences: preferences(),
  },
];

const scanResults = new Map(
  secretScans.map((entry) => [entry.name, scanSecrets(entry.sections, entry.preferences)]),
);

function matchesFor(name: string): SecretMatch[] {
  return scanResults.get(name)?.matches ?? [];
}

function redactionCase(
  name: string,
  sections: LogSection[],
  prefs: RedactionPreferences,
  decisions: Record<string, RedactionDecision>,
) {
  const scan = scanSecrets(sections, prefs);
  return {
    name,
    sections,
    matches: scan.matches,
    decisions,
    expected: redactSections(sections, scan.matches, decisions),
  };
}

const redactionCases = [
  redactionCase(
    "default-redact",
    [section("redact", "password = hunter2 and user@example.com")],
    preferences(),
    {},
  ),
  (() => {
    const sections = [section("keep", "user@example.com and AKIAIOSFODNN7EXAMPLE")];
    const scan = scanSecrets(sections, preferences());
    const decisions: Record<string, RedactionDecision> = {};
    scan.matches.forEach((match, index) => {
      decisions[match.id] = index === 0 ? "keep" : "redact";
    });
    return redactionCase("keep-first", sections, preferences(), decisions);
  })(),
  (() => {
    const sections = [section("overlap", "Key: AKIAIOSFODNN7EXAMPLE")];
    const scan = scanSecrets(sections, preferences());
    const base = scan.matches[0];
    const overlapping = [
      { ...base, id: "overlap-long", start: 5, end: 21 },
      { ...base, id: "overlap-short", start: 5, end: 12 },
      { ...base, id: "overlap-after", start: 21, end: 24 },
    ];
    return {
      name: "overlapping-ranges",
      sections,
      matches: overlapping,
      decisions: {},
      expected: redactSections(sections, overlapping, {}),
    };
  })(),
  (() => {
    const sections = [section("bounds", "short")];
    const scan = scanSecrets([section("x", "AKIAIOSFODNN7EXAMPLE")], preferences());
    const outOfBounds = [{ ...scan.matches[0], id: "oob", start: 0, end: 999 }];
    return {
      name: "out-of-bounds",
      sections,
      matches: outOfBounds,
      decisions: {},
      expected: redactSections(sections, outOfBounds, {}),
    };
  })(),
  redactionCase(
    "empty-matches",
    [section("empty", "nothing secret here")],
    preferences(),
    {},
  ),
];

const redactionOutputs = redactionCases;

const customPatternTests = [
  { name: "valid", pattern: "DEV-[0-9]{4}", flags: "gi", sample: "ticket DEV-1234 then DEV-9999" },
  { name: "no-match", pattern: "DEV-[0-9]{4}", flags: "g", sample: "nothing here" },
  { name: "empty-sample", pattern: "DEV-[0-9]{4}", flags: "g", sample: "   " },
  { name: "invalid-flags", pattern: "x", flags: "z", sample: "x" },
  { name: "invalid-syntax", pattern: "(", flags: "g", sample: "x" },
  { name: "empty-match-pattern", pattern: "a*", flags: "g", sample: "aaa" },
  { name: "unsafe-pattern", pattern: "(a+)+$", flags: "g", sample: "aaaa" },
  { name: "long-match", pattern: "x+", flags: "g", sample: "x".repeat(200) },
];

const DETERMINISTIC_ERRORS = new Set([
  "Pattern cannot be empty.",
  "Pattern must be 300 characters or fewer.",
  "Flags may only contain g, i, m, s, u, or y.",
  "This pattern contains nested quantifiers that can freeze the browser. Simplify it.",
  "Pattern must not match an empty string.",
]);

function errorKind(error: string | undefined): "validation" | "engine-syntax" | undefined {
  if (!error) return undefined;
  return DETERMINISTIC_ERRORS.has(error) ? "validation" : "engine-syntax";
}

const customPatternResults = customPatternTests.map((entry) => {
  const result = testCustomPattern(entry.pattern, entry.flags, entry.sample);
  return { ...entry, expected: { ...result, errorKind: errorKind(result.error) } };
});

const patternValidations = [
  { name: "valid", pattern: "DEV-[0-9]{4}", flags: "gi" },
  { name: "normalizes-y", pattern: "x", flags: "yg" },
  { name: "empty", pattern: "   ", flags: "g" },
  { name: "too-long", pattern: "x".repeat(301), flags: "g" },
  { name: "bad-flags", pattern: "x", flags: "gz" },
  { name: "nested-quantifier", pattern: "(a+)+$", flags: "g" },
  { name: "alternation-quantifier", pattern: "(a|b)+", flags: "g" },
  { name: "huge-repeat", pattern: "a{1000}", flags: "g" },
  { name: "backreference", pattern: "(a)\\1", flags: "g" },
  { name: "lookbehind-allowed", pattern: "(?<=a)b", flags: "g" },
  { name: "invalid-syntax", pattern: "(", flags: "g" },
  { name: "empty-match", pattern: "a*", flags: "g" },
];

const patternValidationResults = patternValidations.map((entry) => {
  const result = validateCustomPattern(entry.pattern, entry.flags);
  return {
    ...entry,
    expected: result.ok
      ? { ok: true as const, flags: result.flags }
      : { ok: false as const, error: result.error, errorKind: errorKind(result.error) },
  };
});

function buildCorpus() {
  const corpus = {
    scans: secretScans.map(({ name, sections, preferences }) => ({
      name,
      sections,
      preferences,
      expected: scanResults.get(name),
    })),
    redactions: redactionOutputs,
    customPatternTests: customPatternResults,
    patternValidations: patternValidationResults,
    redactTextCases: (() => {
      const text = "short";
      const matches = [{ ...matchesFor("all-detectors")[0], start: 0, end: 999, sectionId: "x" }];
      const decisions = {};
      const result = redactText(text, matches, decisions);
      return [
        {
          name: "bounds-are-guarded",
          text,
          matches,
          decisions,
          expected: {
            content: result.content,
            redactions: result.redactions,
            placeholders: Object.fromEntries(result.placeholders),
          },
        },
      ];
    })(),
  };
  return { templates: TEMPLATES, ...tokenize(corpus) };
}

describe("secrets corpus", () => {
  it("matches the recorded TypeScript output", () => {
    const serialized = `${JSON.stringify(buildCorpus(), null, 2)}\n`;
    if (process.env.DEVPROOF_WRITE_FIXTURES === "1") {
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, serialized);
    }
    if (!fs.existsSync(FIXTURE_PATH)) {
      throw new Error(
        `Missing ${FIXTURE_PATH}. Record it with DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/secrets-fixtures.test.ts`,
      );
    }
    expect(serialized).toBe(fs.readFileSync(FIXTURE_PATH, "utf8"));
  });
});
