import type {
  CustomPattern,
  RedactionPreferences,
  SecretCategory,
  SecretMatch,
  SecretScanResult,
  SecretSeverity,
  LogSection,
} from "./types";
import {
  createPositionResolver,
  firstLine,
  isPlaceholderValue,
  maskEmail,
  maskValue,
  truncate,
} from "./utils";

type PreferenceKey = Exclude<keyof RedactionPreferences, "customPatterns">;

interface SecretPattern {
  id: string;
  name: string;
  category: SecretCategory;
  severity: SecretSeverity;
  preference: PreferenceKey;
  placeholder: string;
  description: string;
  regex: RegExp;
  valueGroup?: number | number[];
  minValueLength?: number;
}

const PATTERNS: SecretPattern[] = [
  {
    id: "private-key",
    name: "Private key block",
    category: "private_key",
    severity: "high",
    preference: "privateKeys",
    placeholder: "PRIVATE_KEY",
    description: "PEM private key blocks, including RSA, EC, and OpenSSH keys.",
    regex: /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9]+ )?PRIVATE KEY-----/g,
  },
  {
    id: "private-key-unterminated",
    name: "Unterminated private key",
    category: "private_key",
    severity: "high",
    preference: "privateKeys",
    placeholder: "PRIVATE_KEY",
    description: "A private key header without a visible end marker. The remainder of the section is redacted.",
    regex: /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----[\s\S]*/g,
  },
  {
    id: "aws-access-key",
    name: "AWS access key ID",
    category: "cloud",
    severity: "high",
    preference: "cloudCredentials",
    placeholder: "AWS_ACCESS_KEY",
    description: "AWS access key IDs (AKIA, ASIA, and related prefixes).",
    regex: /\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|APKA|AROA|ASCA)[A-Z0-9]{16}\b/g,
  },
  {
    id: "aws-secret-key",
    name: "AWS secret access key",
    category: "cloud",
    severity: "high",
    preference: "cloudCredentials",
    placeholder: "AWS_SECRET_KEY",
    description: "AWS secret access keys assigned to aws_secret_access_key.",
    regex:
      /(?<![A-Za-z0-9])aws[_-]?secret[_-]?access[_-]?key["']?\s*[:=]\s*(?:"([A-Za-z0-9/+=]{40})"|'([A-Za-z0-9/+=]{40})'|([A-Za-z0-9/+=]{40}))/gi,
    valueGroup: [1, 2, 3],
  },
  {
    id: "github-token",
    name: "GitHub token",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "GITHUB_TOKEN",
    description: "Classic and fine-grained GitHub personal access tokens.",
    regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{20,255})\b/g,
  },
  {
    id: "gitlab-token",
    name: "GitLab token",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "GITLAB_TOKEN",
    description: "GitLab personal and project access tokens.",
    regex: /\bglpat-[A-Za-z0-9_-]{20,255}\b/g,
  },
  {
    id: "npm-token",
    name: "npm token",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "NPM_TOKEN",
    description: "npm automation and publish tokens.",
    regex: /\bnpm_[A-Za-z0-9]{36}\b/g,
  },
  {
    id: "pypi-token",
    name: "PyPI token",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "PYPI_TOKEN",
    description: "PyPI upload tokens.",
    regex: /\bpypi-[A-Za-z0-9_-]{50,}\b/g,
  },
  {
    id: "openai-key",
    name: "OpenAI API key",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "OPENAI_KEY",
    description: "OpenAI project, service-account, and legacy API keys.",
    regex: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: "anthropic-key",
    name: "Anthropic API key",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "ANTHROPIC_KEY",
    description: "Anthropic API keys.",
    regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: "stripe-key",
    name: "Stripe secret key",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "STRIPE_KEY",
    description: "Stripe live and test secret or restricted keys.",
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  },
  {
    id: "google-api-key",
    name: "Google API key",
    category: "cloud",
    severity: "high",
    preference: "cloudCredentials",
    placeholder: "GOOGLE_API_KEY",
    description: "Google Cloud and Firebase API keys.",
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    id: "slack-token",
    name: "Slack token",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "SLACK_TOKEN",
    description: "Slack bot, app, user, and webhook tokens.",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  },
  {
    id: "slack-webhook",
    name: "Slack webhook URL",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "SLACK_WEBHOOK",
    description: "Slack incoming webhook URLs.",
    regex: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g,
  },
  {
    id: "sendgrid-key",
    name: "SendGrid API key",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "SENDGRID_KEY",
    description: "SendGrid API keys.",
    regex: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g,
  },
  {
    id: "jwt",
    name: "JSON Web Token",
    category: "token",
    severity: "high",
    preference: "apiKeys",
    placeholder: "JWT",
    description: "Three-part JWT values, including bearer and session tokens.",
    regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  },
  {
    id: "bearer-token",
    name: "Bearer token",
    category: "token",
    severity: "high",
    preference: "bearerTokens",
    placeholder: "BEARER_TOKEN",
    description: "Tokens following an Authorization: Bearer header.",
    regex: /\bBearer\s+([A-Za-z0-9\-._~+/]{12,}=*)/gi,
    valueGroup: 1,
  },
  {
    id: "basic-auth",
    name: "Basic auth credentials",
    category: "token",
    severity: "high",
    preference: "bearerTokens",
    placeholder: "BASIC_AUTH",
    description: "Base64 credentials following Authorization: Basic.",
    regex: /\bAuthorization\s*:\s*Basic\s+([A-Za-z0-9+/=]{8,})/gi,
    valueGroup: 1,
  },
  {
    id: "azure-account-key",
    name: "Azure storage account key",
    category: "cloud",
    severity: "high",
    preference: "cloudCredentials",
    placeholder: "AZURE_ACCOUNT_KEY",
    description: "AccountKey values in Azure Storage connection strings.",
    regex: /\bAccountKey=([A-Za-z0-9+/=]{20,})/gi,
    valueGroup: 1,
  },
  {
    id: "digitalocean-token",
    name: "DigitalOcean token",
    category: "cloud",
    severity: "high",
    preference: "cloudCredentials",
    placeholder: "DIGITALOCEAN_TOKEN",
    description: "DigitalOcean personal access tokens.",
    regex: /\bdop_v1_[a-f0-9]{64}\b/g,
  },
  {
    id: "heroku-key",
    name: "Heroku API key",
    category: "cloud",
    severity: "high",
    preference: "cloudCredentials",
    placeholder: "HEROKU_KEY",
    description: "Heroku API keys.",
    regex: /\bHRKU-[A-Za-z0-9_-]{20,}\b/g,
  },
  {
    id: "twilio-key",
    name: "Twilio API key",
    category: "cloud",
    severity: "high",
    preference: "cloudCredentials",
    placeholder: "TWILIO_KEY",
    description: "Twilio API key SIDs.",
    regex: /\bSK[0-9a-fA-F]{32}\b/g,
  },
  {
    id: "connection-password",
    name: "Connection string password",
    category: "connection",
    severity: "high",
    preference: "connectionStrings",
    placeholder: "DB_PASSWORD",
    description: "Passwords embedded in database and message-broker connection URLs.",
    regex:
      /\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver|clickhouse|ftp|sftp):\/\/[^\s:@/]+:)([^\s@/]+)(@)/g,
    valueGroup: 2,
  },
  {
    id: "url-password",
    name: "URL password",
    category: "connection",
    severity: "high",
    preference: "connectionStrings",
    placeholder: "URL_PASSWORD",
    description: "Passwords embedded in HTTP or HTTPS URLs.",
    regex: /\b(https?:\/\/[^\s:@/]+:)([^\s@/]+)(@)/g,
    valueGroup: 2,
  },
  {
    id: "password-assignment",
    name: "Password assignment",
    category: "password",
    severity: "high",
    preference: "passwords",
    placeholder: "PASSWORD",
    description: "Password, passphrase, and secret values assigned in config or logs.",
    regex: /(?<![A-Za-z0-9])(?:password|passwd|pwd|passphrase|secret|client_secret|api_secret|auth_token|access_token|refresh_token)\b["']?\s*[:=]\s*(?:"([^"\n]{3,200})"|'([^'\n]{3,200})'|([^\s,;)\]}]{3,200}))/gi,
    valueGroup: [1, 2, 3],
  },
  {
    id: "generic-assignment",
    name: "API key or token assignment",
    category: "generic",
    severity: "medium",
    preference: "apiKeys",
    placeholder: "API_KEY",
    description: "Generic api_key, access_key, token, and secret_key assignments.",
    regex: /(?<![A-Za-z0-9])(?:api[_-]?key|apikey|access[_-]?key|secret[_-]?key|auth[_-]?token|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|token)\b["']?\s*[:=]\s*(?:"([^"\n]{12,300})"|'([^'\n]{12,300})'|([A-Za-z0-9_\-./+=]{12,300}))/gi,
    valueGroup: [1, 2, 3],
  },
  {
    id: "high-entropy-assignment",
    name: "High-entropy secret",
    category: "generic",
    severity: "medium",
    preference: "highEntropy",
    placeholder: "HIGH_ENTROPY_SECRET",
    description: "Long quoted values assigned to key, salt, hash, or credential fields.",
    regex: /(?<![A-Za-z0-9])(?:key|salt|hash|signature|credential|passphrase)\b["']?\s*[:=]\s*["']([A-Za-z0-9+/=_\-]{32,300})["']/gi,
    valueGroup: 1,
  },
  {
    id: "email",
    name: "Email address",
    category: "email",
    severity: "low",
    preference: "emails",
    placeholder: "EMAIL",
    description: "Email addresses, including addresses in headers and user fields.",
    regex:
      /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}\b/g,
    minValueLength: 6,
  },
];

const PATTERN_PRIORITY = new Map(PATTERNS.map((pattern, index) => [pattern.id, index]));

function withIndices(regex: RegExp): RegExp {
  const flags = regex.flags.includes("d") ? regex.flags : `${regex.flags}d`;
  return new RegExp(regex.source, flags);
}

type IndexedExecArray = RegExpExecArray & {
  indices?: Array<[number, number] | undefined>;
};

function pickGroup(match: IndexedExecArray, groups: number | number[] | undefined): {
  value: string;
  start: number;
  end: number;
} | null {
  const list = Array.isArray(groups) ? groups : [groups ?? 0];
  for (const group of list) {
    const value = match[group];
    if (value === undefined || value === "") continue;
    const indices = match.indices?.[group];
    if (indices) {
      return { value, start: indices[0], end: indices[1] };
    }
    const offset = match[0].indexOf(value);
    if (offset === -1) continue;
    return { value, start: match.index + offset, end: match.index + offset + value.length };
  }
  return null;
}

export function isPotentiallyUnsafePattern(pattern: string): boolean {
  if (pattern.length > 300) return true;
  if (/\{\d{4,}(?:,\d*)?\}/.test(pattern)) return true;
  if (/\([^()]*[+*][^()]*\)\s*(?:[+*]|\{\d*,?\d*\})/.test(pattern)) return true;
  if (/\([^()]*\|[^()]*\)\s*[+*]/.test(pattern)) return true;
  if (/\\[1-9]/.test(pattern)) return true;
  return false;
}

export function validateCustomPattern(
  pattern: string,
  flags = "gi",
): { ok: true; flags: string } | { ok: false; error: string } {
  const source = pattern.trim();
  if (!source) return { ok: false, error: "Pattern cannot be empty." };
  if (source.length > 300) return { ok: false, error: "Pattern must be 300 characters or fewer." };
  if (!/^[gimsuy]*$/.test(flags)) {
    return { ok: false, error: "Flags may only contain g, i, m, s, u, or y." };
  }
  if (isPotentiallyUnsafePattern(source)) {
    return {
      ok: false,
      error: "This pattern contains nested quantifiers that can freeze the browser. Simplify it.",
    };
  }
  const normalizedFlags = Array.from(new Set(`${flags.replace(/y/g, "")}g`)).join("");
  try {
    const regex = new RegExp(source, normalizedFlags);
    regex.lastIndex = 0;
    const test = regex.exec("");
    if (test && test[0] === "") {
      return { ok: false, error: "Pattern must not match an empty string." };
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Invalid regular expression.",
    };
  }
  return { ok: true, flags: normalizedFlags };
}

function placeholderForCustom(pattern: CustomPattern): string {
  const name = pattern.name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return `CUSTOM_${name || "PATTERN"}`;
}

export function scanSecrets(sections: LogSection[], preferences: RedactionPreferences): SecretScanResult {
  const candidates: SecretMatch[] = [];
  const issues: string[] = [];
  const byCategory: Record<string, number> = {};

  for (const section of sections) {
    if (!section.content) continue;
    const positionAt = createPositionResolver(section.content);
    const sectionMatches: SecretMatch[] = [];
    const perSectionLimit = 600;

    const collect = (
      patternId: string,
      patternName: string,
      category: SecretCategory,
      severity: SecretSeverity,
      placeholder: string,
      custom: boolean,
      regex: RegExp,
      valueGroup: number | number[] | undefined,
      minValueLength: number,
    ) => {
      const scanner = withIndices(regex);
      let match: IndexedExecArray | null;
      let guard = 0;
      while ((match = scanner.exec(section.content) as IndexedExecArray | null) !== null) {
        guard += 1;
        if (guard > perSectionLimit) {
          issues.push(`Stopped scanning “${section.name}” after ${perSectionLimit} matches.`);
          break;
        }
        if (sectionMatches.length >= 2_000) {
          issues.push(`“${section.name}” contains a very large number of matches; only the first 2,000 are shown.`);
          break;
        }
        if (match[0].length === 0) {
          scanner.lastIndex += 1;
          continue;
        }
        const picked = pickGroup(match, valueGroup);
        if (!picked) continue;
        const value = picked.value;
        if (value.trim().length < minValueLength) continue;
        if (isPlaceholderValue(value)) continue;
        if (picked.start < 0 || picked.end > section.content.length) continue;
        const position = positionAt(picked.start);
        const masked =
          category === "private_key"
            ? "•••••• PRIVATE KEY BLOCK ••••••"
            : category === "email"
              ? maskEmail(value)
              : maskValue(value);
        sectionMatches.push({
          id: `${section.id}:s:${patternId}:${picked.start}:${picked.end}`,
          patternId,
          patternName,
          category,
          severity,
          sectionId: section.id,
          start: picked.start,
          end: picked.end,
          value,
          line: position.line,
          column: position.column,
          masked,
          placeholder: `[REDACTED:${placeholder}]`,
          custom,
        });
      }
    };

    for (const pattern of PATTERNS) {
      if (!preferences[pattern.preference]) continue;
      collect(
        pattern.id,
        pattern.name,
        pattern.category,
        pattern.severity,
        pattern.placeholder,
        false,
        pattern.regex,
        pattern.valueGroup,
        pattern.minValueLength ?? 4,
      );
    }

    for (const customPattern of preferences.customPatterns) {
      if (!customPattern.enabled) continue;
      const validation = validateCustomPattern(customPattern.pattern, customPattern.flags);
      if (!validation.ok) {
        issues.push(`Custom pattern “${customPattern.name}” is invalid and was skipped: ${validation.error}`);
        continue;
      }
      try {
        collect(
          `custom-${customPattern.id}`,
          customPattern.name || "Custom pattern",
          "custom",
          "medium",
          placeholderForCustom(customPattern),
          true,
          new RegExp(customPattern.pattern, validation.flags),
          0,
          3,
        );
      } catch {
        issues.push(`Custom pattern “${customPattern.name}” could not be compiled.`);
      }
    }

    // Resolve overlaps by pattern priority, then by earliest and longest match.
    const sorted = [...sectionMatches].sort((a, b) => {
      const priorityA = PATTERN_PRIORITY.get(a.patternId) ?? 1_000;
      const priorityB = PATTERN_PRIORITY.get(b.patternId) ?? 1_000;
      return priorityA - priorityB || a.start - b.start || b.end - a.end;
    });
    const accepted: SecretMatch[] = [];
    for (const candidate of sorted) {
      const overlaps = accepted.some(
        (existing) => candidate.start < existing.end && candidate.end > existing.start,
      );
      if (!overlaps) accepted.push(candidate);
    }
    accepted.sort((a, b) => a.start - b.start);

    for (const match of accepted) {
      candidates.push(match);
      byCategory[match.category] = (byCategory[match.category] ?? 0) + 1;
    }
  }

  const bySection: Record<string, SecretMatch[]> = {};
  for (const match of candidates) {
    (bySection[match.sectionId] ??= []).push(match);
  }

  return {
    matches: candidates,
    bySection,
    total: candidates.length,
    byCategory,
    issues: [...new Set(issues)],
  };
}

export function testCustomPattern(
  pattern: string,
  flags: string,
  sample: string,
): { ok: boolean; error?: string; matches: string[] } {
  const validation = validateCustomPattern(pattern, flags);
  if (!validation.ok) return { ok: false, error: validation.error, matches: [] };
  if (!sample.trim()) return { ok: true, matches: [] };
  try {
    const regex = new RegExp(pattern.trim(), validation.flags);
    const matches: string[] = [];
    let match: RegExpExecArray | null;
    let guard = 0;
    while ((match = regex.exec(sample)) !== null && guard < 20) {
      guard += 1;
      if (match[0].length === 0) {
        regex.lastIndex += 1;
        continue;
      }
      matches.push(truncate(match[0], 120));
    }
    return { ok: true, matches };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Invalid regular expression.",
      matches: [],
    };
  }
}

export function describeSecretMatch(match: SecretMatch): string {
  return `${match.patternName} · ${firstLine(match.value)}`;
}

export { PATTERNS as SECRET_PATTERNS };
