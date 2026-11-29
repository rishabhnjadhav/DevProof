export type LogSource = "paste" | "upload";

export interface LogSection {
  id: string;
  name: string;
  source: LogSource;
  content: string;
  createdAt: string;
  fileName?: string;
  bytes: number;
}

export type LogLevel = "fatal" | "error" | "warn" | "info" | "debug" | "trace" | "unknown";

export interface StackFrame {
  id: string;
  sectionId: string;
  line: number;
  raw: string;
  functionName?: string;
  file?: string;
  lineNumber?: number;
  column?: number;
  language: "javascript" | "python" | "java" | "dotnet" | "go" | "ruby" | "generic";
}

export interface ErrorFinding {
  id: string;
  sectionId: string;
  sectionName: string;
  line: number;
  level: "error" | "fatal" | "critical";
  message: string;
  raw: string;
  exceptionType?: string;
  timestamp?: string;
  stack?: string;
  frameCount: number;
}

export interface WarningFinding {
  id: string;
  sectionId: string;
  sectionName: string;
  line: number;
  message: string;
  raw: string;
  timestamp?: string;
}

export interface TimestampFinding {
  id: string;
  sectionId: string;
  line: number;
  value: string;
  format: "iso" | "date-time" | "time" | "syslog" | "bracketed";
}

export interface FileReference {
  path: string;
  line?: number;
  column?: number;
  occurrences: number;
  sectionIds: string[];
  source: "stack-frame" | "log-text";
}

export interface RepeatedGroup {
  key: string;
  message: string;
  exceptionType?: string;
  level: LogLevel;
  count: number;
  occurrences: { sectionId: string; line: number }[];
}

export interface RelatedEntry {
  sectionId: string;
  line: number;
  text: string;
  level: LogLevel;
  relation: "before" | "after";
}

export interface SectionAnalysis {
  sectionId: string;
  name: string;
  lineCount: number;
  bytes: number;
  errorCount: number;
  warningCount: number;
  timestampCount: number;
  frameCount: number;
  levels: Record<LogLevel, number>;
  primaryError?: string;
  exceptionType?: string;
  stackTrace?: string;
}

export interface AnalysisResult {
  version: 1;
  analyzedAt: string;
  signature: string;
  totalLines: number;
  totalBytes: number;
  sections: SectionAnalysis[];
  errors: ErrorFinding[];
  warnings: WarningFinding[];
  frames: StackFrame[];
  files: FileReference[];
  timestamps: TimestampFinding[];
  repeated: RepeatedGroup[];
  related: RelatedEntry[];
  primaryErrorId?: string;
  stackTrace?: string;
  exceptionType?: string;
  logLevels: Record<LogLevel, number>;
  truncated: boolean;
  notes: string[];
}

export type SecretCategory =
  | "cloud"
  | "token"
  | "password"
  | "private_key"
  | "email"
  | "connection"
  | "generic"
  | "custom";

export type SecretSeverity = "high" | "medium" | "low";

export interface SecretMatch {
  id: string;
  patternId: string;
  patternName: string;
  category: SecretCategory;
  severity: SecretSeverity;
  sectionId: string;
  start: number;
  end: number;
  value: string;
  line: number;
  column: number;
  masked: string;
  placeholder: string;
  custom: boolean;
}

export interface SecretScanResult {
  matches: SecretMatch[];
  bySection: Record<string, SecretMatch[]>;
  total: number;
  byCategory: Record<string, number>;
  issues: string[];
}

export type RedactionDecision = "redact" | "keep";

export interface RedactionSummary {
  detected: number;
  redacted: number;
  kept: number;
  byCategory: Record<string, number>;
  placeholders: { placeholder: string; count: number }[];
  reportFields?: number;
}

export interface SanitizedSection {
  sectionId: string;
  name: string;
  content: string;
  redactions: number;
}

export interface RedactionResult {
  sections: SanitizedSection[];
  summary: RedactionSummary;
  sanitizedText: string;
}

export interface CustomPattern {
  id: string;
  name: string;
  pattern: string;
  flags: string;
  enabled: boolean;
  createdAt: string;
}

export interface RedactionPreferences {
  emails: boolean;
  passwords: boolean;
  apiKeys: boolean;
  bearerTokens: boolean;
  privateKeys: boolean;
  connectionStrings: boolean;
  cloudCredentials: boolean;
  highEntropy: boolean;
  customPatterns: CustomPattern[];
}

export interface FilePreferences {
  maxFileSizeMb: number;
  maxTotalSizeMb: number;
  maxSections: number;
}

export type ThemePreference = "system" | "light" | "dark";

export interface AppSettings {
  version: 1;
  theme: ThemePreference;
  redaction: RedactionPreferences;
  files: FilePreferences;
  showLineNumbers: boolean;
}

export const BUG_CATEGORIES = [
  "runtime",
  "build",
  "dependency",
  "database",
  "network",
  "authentication",
  "configuration",
  "testing",
  "performance",
  "unknown",
] as const;

export type BugCategory = (typeof BUG_CATEGORIES)[number];

export interface EnvironmentDetails {
  os: string;
  runtime: string;
  browser: string;
  appVersion: string;
  deployment: string;
  dependencies: string;
}

export interface ReportDraft {
  version: 1;
  title: string;
  summary: string;
  category: BugCategory;
  errorMessage: string;
  stackTrace: string;
  reproductionSteps: string[];
  expectedBehavior: string;
  actualBehavior: string;
  environment: EnvironmentDetails;
  notes: string;
  includeLogs: boolean;
  includedSectionIds: string[];
  createdAt: string;
  updatedAt: string;
  source: {
    sectionNames: string[];
    analyzedAt: string;
    errorCount: number;
    warningCount: number;
  };
}

export interface SharedReportPayload {
  version: 1;
  report: ReportDraft;
  logs: { name: string; content: string; redactions: number }[];
  redactionSummary: RedactionSummary;
  sharedAt: string;
}

export interface ShareRecord {
  id: string;
  url: string;
  title: string;
  createdAt: string;
  expiresAt: string;
  deleteToken: string;
}

export interface DraftState {
  sections: LogSection[];
  analysis: AnalysisResult | null;
  report: ReportDraft | null;
  decisions: Record<string, RedactionDecision>;
}

export interface ShareResponse {
  id: string;
  url: string;
  deleteToken: string;
  createdAt: string;
  expiresAt: string;
  serverRedactions: number;
}
