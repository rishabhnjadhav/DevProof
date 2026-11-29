import { sanitizeReportFields } from "@/lib/export";
import { redactText } from "@/lib/redact";
import { scanSecrets, validateCustomPattern } from "@/lib/secrets";
import type {
  LogSection,
  RedactionPreferences,
  RedactionSummary,
  SharedReportPayload,
} from "@/lib/types";
import { byteSize, stripControlCharacters } from "@/lib/utils";
import type { ShareRequest } from "@/lib/validation";

export const SERVER_REDACTION_PREFERENCES: RedactionPreferences = {
  emails: true,
  passwords: true,
  apiKeys: true,
  bearerTokens: true,
  privateKeys: true,
  connectionStrings: true,
  cloudCredentials: true,
  highEntropy: true,
  customPatterns: [],
};

function stripDeep<T>(value: T): T {
  if (typeof value === "string") return stripControlCharacters(value) as T;
  if (Array.isArray(value)) return value.map((item) => stripDeep(item)) as T;
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      output[key] = stripDeep(entry);
    }
    return output as T;
  }
  return value;
}

function makeLogSection(id: string, name: string, content: string): LogSection {
  return {
    id,
    name,
    source: "paste",
    content,
    createdAt: new Date().toISOString(),
    bytes: byteSize(content),
  };
}

/**
 * The client already sanitizes logs and report fields. This independent server pass
 * is a safety net: it always applies every built-in detector, plus the submitted
 * custom patterns, and never stores anything it can still identify as a secret.
 */
export function sanitizeShareRequest(input: ShareRequest): {
  payload: SharedReportPayload;
  serverRedactions: number;
} {
  const customPatterns = input.customPatterns
    .filter((pattern) => pattern.enabled)
    .filter((pattern) => validateCustomPattern(pattern.pattern, pattern.flags).ok);

  const preferences: RedactionPreferences = {
    ...SERVER_REDACTION_PREFERENCES,
    customPatterns,
  };

  const reportFields = sanitizeReportFields(input.report, preferences);
  const report = reportFields.report;

  const logSections: LogSection[] = [];
  input.logs.forEach((log, index) => {
    logSections.push(makeLogSection(`log-${index}`, log.name || `Log ${index + 1}`, log.content));
    logSections.push(makeLogSection(`name-${index}`, `Log ${index + 1} name`, log.name));
  });

  const scan = scanSecrets(logSections, preferences);
  const placeholders = new Map<string, number>();
  const addPlaceholders = (entries: Iterable<[string, number]>) => {
    for (const [placeholder, count] of entries) {
      placeholders.set(placeholder, (placeholders.get(placeholder) ?? 0) + count);
    }
  };
  addPlaceholders(Object.entries(reportFields.placeholders));

  let logRedactions = 0;
  const logs = input.logs.map((log, index) => {
    const contentMatches = scan.matches.filter((match) => match.sectionId === `log-${index}`);
    const nameMatches = scan.matches.filter((match) => match.sectionId === `name-${index}`);
    const contentResult = redactText(log.content, contentMatches, {});
    const nameResult = redactText(log.name, nameMatches, {});
    logRedactions += contentResult.redactions + nameResult.redactions;
    addPlaceholders(contentResult.placeholders);
    addPlaceholders(nameResult.placeholders);
    return {
      name: nameResult.content || `Log ${index + 1}`,
      content: contentResult.content,
      redactions: contentResult.redactions + nameResult.redactions,
    };
  });

  const detected = scan.matches.length + reportFields.redactions;
  const redactionSummary: RedactionSummary = {
    detected,
    redacted: detected,
    kept: 0,
    byCategory: scan.byCategory,
    placeholders: [...placeholders.entries()]
      .map(([placeholder, count]) => ({ placeholder, count }))
      .sort((a, b) => b.count - a.count || a.placeholder.localeCompare(b.placeholder)),
    reportFields: reportFields.redactions,
  };

  const sharedAt = new Date().toISOString();
  const payload: SharedReportPayload = {
    version: 1,
    report: {
      ...report,
      includeLogs: report.includeLogs && logs.length > 0,
      includedSectionIds: report.includeLogs ? report.includedSectionIds : [],
    },
    logs: report.includeLogs ? logs : [],
    redactionSummary,
    sharedAt,
  };

  return {
    payload: stripDeep(payload),
    serverRedactions: logRedactions + reportFields.redactions,
  };
}
