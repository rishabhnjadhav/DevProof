import { z } from "zod";
import { BUG_CATEGORIES, LIMITS } from "./constants";
import type { AppSettings } from "./types";

const dateString = z.string().min(1).max(64);

export const customPatternSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().trim().min(1, "Give the pattern a name.").max(60),
  pattern: z.string().trim().min(1, "Pattern cannot be empty.").max(LIMITS.maxPatternLength),
  flags: z
    .string()
    .max(6)
    .regex(/^[gimsuy]*$/, "Flags may only contain g, i, m, s, u, or y."),
  enabled: z.boolean(),
  createdAt: dateString,
});

export const redactionPreferencesSchema = z.object({
  emails: z.boolean(),
  passwords: z.boolean(),
  apiKeys: z.boolean(),
  bearerTokens: z.boolean(),
  privateKeys: z.boolean(),
  connectionStrings: z.boolean(),
  cloudCredentials: z.boolean(),
  highEntropy: z.boolean(),
  customPatterns: z.array(customPatternSchema).max(LIMITS.maxCustomPatterns),
});

export const filePreferencesSchema = z.object({
  maxFileSizeMb: z.number().min(LIMITS.minFileSizeMb).max(LIMITS.maxFileSizeMb),
  maxTotalSizeMb: z.number().min(LIMITS.minTotalSizeMb).max(LIMITS.maxTotalSizeMb),
  maxSections: z.number().int().min(LIMITS.minSections).max(LIMITS.maxSections),
});

export const appSettingsSchema = z.object({
  version: z.literal(1),
  theme: z.enum(["system", "light", "dark"]),
  redaction: redactionPreferencesSchema,
  files: filePreferencesSchema,
  showLineNumbers: z.boolean(),
});

export const environmentSchema = z.object({
  os: z.string().max(200),
  runtime: z.string().max(200),
  browser: z.string().max(200),
  appVersion: z.string().max(200),
  deployment: z.string().max(200),
  dependencies: z.string().max(1_000),
});

export const reportDraftSchema = z.object({
  version: z.literal(1),
  title: z.string().trim().min(1, "A bug title is required.").max(LIMITS.maxReportTitle),
  summary: z.string().max(8_000),
  category: z.enum(BUG_CATEGORIES),
  errorMessage: z.string().max(LIMITS.maxReportText),
  stackTrace: z.string().max(50_000),
  reproductionSteps: z.array(z.string().max(2_000)).max(20),
  expectedBehavior: z.string().max(5_000),
  actualBehavior: z.string().max(5_000),
  environment: environmentSchema,
  notes: z.string().max(LIMITS.maxReportText),
  includeLogs: z.boolean(),
  includedSectionIds: z.array(z.string().max(100)).max(LIMITS.maxSections),
  createdAt: dateString,
  updatedAt: dateString,
  source: z.object({
    sectionNames: z.array(z.string().max(200)).max(LIMITS.maxSections),
    analyzedAt: dateString,
    errorCount: z.number().int().min(0).max(1_000_000),
    warningCount: z.number().int().min(0).max(1_000_000),
  }),
});

export const shareLogSchema = z.object({
  name: z.string().max(120),
  content: z.string().max(LIMITS.maxShareLogChars),
  redactions: z.number().int().min(0).max(100_000),
});

export const redactionSummarySchema = z.object({
  detected: z.number().int().min(0).max(1_000_000),
  redacted: z.number().int().min(0).max(1_000_000),
  kept: z.number().int().min(0).max(1_000_000),
  byCategory: z.record(z.string().max(40), z.number().int().min(0).max(1_000_000)),
  placeholders: z
    .array(
      z.object({
        placeholder: z.string().max(120),
        count: z.number().int().min(0).max(1_000_000),
      }),
    )
    .max(100),
});

export const shareRequestSchema = z
  .object({
    report: reportDraftSchema,
    logs: z.array(shareLogSchema).max(LIMITS.maxLogsPerShare),
    redactionSummary: redactionSummarySchema,
    customPatterns: z.array(customPatternSchema).max(LIMITS.maxCustomPatterns).optional().default([]),
  })
  .superRefine((value, ctx) => {
    const totalLogChars = value.logs.reduce((total, log) => total + log.content.length, 0);
    if (totalLogChars > LIMITS.maxShareLogChars * 2) {
      ctx.addIssue({
        code: "custom",
        path: ["logs"],
        message: "Combined log content is too large to publish. Include fewer sections.",
      });
    }
    if (value.report.includeLogs && value.logs.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["logs"],
        message: "The report includes logs, but no sanitized log sections were supplied.",
      });
    }
    if (value.logs.some((log) => !log.content.trim())) {
      ctx.addIssue({
        code: "custom",
        path: ["logs"],
        message: "Empty log sections cannot be published.",
      });
    }
  });

export const reportIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/, "Invalid report identifier.");
export const deleteTokenSchema = z.string().min(20).max(200);

export type ShareRequest = z.infer<typeof shareRequestSchema>;

export function normalizeSettings(raw: unknown): AppSettings {
  const parsed = appSettingsSchema.safeParse(raw);
  if (parsed.success) return parsed.data;

  const fallback = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const redaction =
    fallback.redaction && typeof fallback.redaction === "object"
      ? (fallback.redaction as Record<string, unknown>)
      : {};
  const files =
    fallback.files && typeof fallback.files === "object" ? (fallback.files as Record<string, unknown>) : {};

  const candidate: AppSettings = {
    version: 1,
    theme:
      fallback.theme === "light" || fallback.theme === "dark" || fallback.theme === "system"
        ? fallback.theme
        : "system",
    redaction: {
      emails: typeof redaction.emails === "boolean" ? redaction.emails : true,
      passwords: typeof redaction.passwords === "boolean" ? redaction.passwords : true,
      apiKeys: typeof redaction.apiKeys === "boolean" ? redaction.apiKeys : true,
      bearerTokens: typeof redaction.bearerTokens === "boolean" ? redaction.bearerTokens : true,
      privateKeys: typeof redaction.privateKeys === "boolean" ? redaction.privateKeys : true,
      connectionStrings: typeof redaction.connectionStrings === "boolean" ? redaction.connectionStrings : true,
      cloudCredentials:
        typeof redaction.cloudCredentials === "boolean" ? redaction.cloudCredentials : true,
      highEntropy: typeof redaction.highEntropy === "boolean" ? redaction.highEntropy : true,
      customPatterns: Array.isArray(redaction.customPatterns)
        ? redaction.customPatterns
            .map((item) => customPatternSchema.safeParse(item))
            .filter((item) => item.success)
            .map((item) => item.data)
            .slice(0, LIMITS.maxCustomPatterns)
        : [],
    },
    files: {
      maxFileSizeMb:
        typeof files.maxFileSizeMb === "number"
          ? Math.min(LIMITS.maxFileSizeMb, Math.max(LIMITS.minFileSizeMb, files.maxFileSizeMb))
          : 2,
      maxTotalSizeMb:
        typeof files.maxTotalSizeMb === "number"
          ? Math.min(LIMITS.maxTotalSizeMb, Math.max(LIMITS.minTotalSizeMb, files.maxTotalSizeMb))
          : 8,
      maxSections:
        typeof files.maxSections === "number"
          ? Math.min(LIMITS.maxSections, Math.max(LIMITS.minSections, Math.round(files.maxSections)))
          : 10,
    },
    showLineNumbers: typeof fallback.showLineNumbers === "boolean" ? fallback.showLineNumbers : true,
  };

  const normalized = appSettingsSchema.safeParse(candidate);
  return normalized.success ? normalized.data : {
    version: 1,
    theme: "system",
    redaction: {
      emails: true,
      passwords: true,
      apiKeys: true,
      bearerTokens: true,
      privateKeys: true,
      connectionStrings: true,
      cloudCredentials: true,
      highEntropy: true,
      customPatterns: [],
    },
    files: { maxFileSizeMb: 2, maxTotalSizeMb: 8, maxSections: 10 },
    showLineNumbers: true,
  };
}
