import type { AppSettings, BugCategory, LogLevel, SecretCategory } from "./types";

export const APP_NAME = "DevProof";
export const APP_TAGLINE = "Turn raw logs into reports worth reading.";
export const DRAFT_STORAGE_KEY = "devproof.draft.v1";
export const SETTINGS_STORAGE_KEY = "devproof.settings.v1";
export const SHARES_STORAGE_KEY = "devproof.shares.v1";
export const IDB_NAME = "devproof";
export const IDB_STORE = "kv";
export const DRAFT_IDB_KEY = "draft";

export const LIMITS = {
  minFileSizeMb: 0.25,
  maxFileSizeMb: 5,
  minTotalSizeMb: 1,
  maxTotalSizeMb: 12,
  minSections: 1,
  maxSections: 20,
  maxSectionChars: 5 * 1024 * 1024,
  maxReportTitle: 200,
  maxReportText: 12_000,
  maxLogsPerShare: 12,
  maxShareLogChars: 250_000,
  maxCustomPatterns: 20,
  maxPatternLength: 300,
  maxSharePayloadBytes: 512 * 1024,
  analysisMaxLines: 20_000,
  analysisMaxErrors: 300,
  analysisMaxFrames: 1_000,
  analysisMaxWarnings: 300,
  analysisMaxRepeated: 60,
  analysisMaxRelated: 120,
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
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
  files: {
    maxFileSizeMb: 2,
    maxTotalSizeMb: 8,
    maxSections: 10,
  },
  showLineNumbers: true,
};

export const CATEGORY_LABELS: Record<BugCategory, string> = {
  runtime: "Runtime error",
  build: "Build / compile",
  dependency: "Dependency",
  database: "Database",
  network: "Network / API",
  authentication: "Authentication",
  configuration: "Configuration",
  testing: "Tests",
  performance: "Performance",
  unknown: "Uncategorized",
};

export const CATEGORY_DESCRIPTIONS: Record<BugCategory, string> = {
  runtime: "An exception or crash while code was running.",
  build: "A compiler, bundler, or build pipeline failure.",
  dependency: "A package, version, or module resolution problem.",
  database: "A query, connection, or migration failure.",
  network: "A request, socket, DNS, or upstream service failure.",
  authentication: "A login, token, permission, or authorization failure.",
  configuration: "A missing or invalid environment/config value.",
  testing: "A failing unit, integration, or end-to-end test.",
  performance: "Slowness, memory pressure, or resource exhaustion.",
  unknown: "Not enough evidence to choose a category.",
};

export const LOG_LEVEL_LABELS: Record<LogLevel, string> = {
  fatal: "Fatal",
  error: "Error",
  warn: "Warning",
  info: "Info",
  debug: "Debug",
  trace: "Trace",
  unknown: "Unclassified",
};

export const SECRET_CATEGORY_LABELS: Record<SecretCategory, string> = {
  cloud: "Cloud credential",
  token: "Access token",
  password: "Password",
  private_key: "Private key",
  email: "Email address",
  connection: "Connection string",
  generic: "Generic secret",
  custom: "Custom pattern",
};

export const LOG_LEVEL_ORDER: LogLevel[] = [
  "fatal",
  "error",
  "warn",
  "info",
  "debug",
  "trace",
  "unknown",
];

export const ACCEPTED_FILE_EXTENSIONS = [
  ".log",
  ".txt",
  ".text",
  ".out",
  ".err",
  ".json",
  ".ndjson",
  ".md",
  ".csv",
  ".tsv",
  ".xml",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".conf",
  ".trace",
] as const;

export const ACCEPTED_FILE_TYPES = ACCEPTED_FILE_EXTENSIONS.join(",");

export const SHARE_TTL_DAYS = 30;

export { BUG_CATEGORIES } from "./types";
