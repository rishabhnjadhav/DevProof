//! Secret detection, ported from `lib/secrets.ts`.
//!
//! Patterns run on the ECMAScript engine (`regress`) because the TypeScript
//! detectors use lookbehind, and because JavaScript's ASCII `\d`/`\w`/`\b`,
//! Unicode `\s` and non-`u` case folding must be preserved exactly. Match
//! offsets are converted from Rust byte offsets to JavaScript UTF-16 offsets.

use crate::js;
use crate::matcher::Matcher;
use crate::types::{
    LogSection, RedactionPreferences, SecretCategory, SecretMatch, SecretScanResult, SecretSeverity,
};
use indexmap::IndexMap;
use std::collections::{BTreeMap, HashSet};
use std::ops::Range;
use std::sync::LazyLock;

/// Which preference toggles a detector.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PreferenceKey {
    Emails,
    Passwords,
    ApiKeys,
    BearerTokens,
    PrivateKeys,
    ConnectionStrings,
    CloudCredentials,
    HighEntropy,
}

/// Metadata and compiled matcher for one built-in detector.
pub struct SecretPattern {
    pub id: &'static str,
    pub name: &'static str,
    pub category: SecretCategory,
    pub severity: SecretSeverity,
    pub preference: PreferenceKey,
    pub placeholder: &'static str,
    pub description: &'static str,
    regex: Matcher,
    value_groups: &'static [usize],
    min_value_length: usize,
}

impl SecretPattern {
    fn value_groups(&self) -> &'static [usize] {
        if self.value_groups.is_empty() {
            &[0]
        } else {
            self.value_groups
        }
    }
}

static PATTERNS: LazyLock<Vec<SecretPattern>> = LazyLock::new(|| {
    vec![
        SecretPattern {
            id: "private-key",
            name: "Private key block",
            category: SecretCategory::PrivateKey,
            severity: SecretSeverity::High,
            preference: PreferenceKey::PrivateKeys,
            placeholder: "PRIVATE_KEY",
            description: "PEM private key blocks, including RSA, EC, and OpenSSH keys.",
            regex: Matcher::ecma(
                r"-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9]+ )?PRIVATE KEY-----",
                "g",
            ),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "private-key-unterminated",
            name: "Unterminated private key",
            category: SecretCategory::PrivateKey,
            severity: SecretSeverity::High,
            preference: PreferenceKey::PrivateKeys,
            placeholder: "PRIVATE_KEY",
            description: "A private key header without a visible end marker. The remainder of the section is redacted.",
            regex: Matcher::ecma(
                r"-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----[\s\S]*",
                "g",
            ),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "aws-access-key",
            name: "AWS access key ID",
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            preference: PreferenceKey::CloudCredentials,
            placeholder: "AWS_ACCESS_KEY",
            description: "AWS access key IDs (AKIA, ASIA, and related prefixes).",
            regex: Matcher::ecma(
                r"\b(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|APKA|AROA|ASCA)[A-Z0-9]{16}\b",
                "g",
            ),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "aws-secret-key",
            name: "AWS secret access key",
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            preference: PreferenceKey::CloudCredentials,
            placeholder: "AWS_SECRET_KEY",
            description: "AWS secret access keys assigned to aws_secret_access_key.",
            regex: Matcher::ecma(
                r#"(?<![A-Za-z0-9])aws[_-]?secret[_-]?access[_-]?key["']?\s*[:=]\s*(?:"([A-Za-z0-9/+=]{40})"|'([A-Za-z0-9/+=]{40})'|([A-Za-z0-9/+=]{40}))"#,
                "gi",
            ),
            value_groups: &[1, 2, 3],
            min_value_length: 4,
        },
        SecretPattern {
            id: "github-token",
            name: "GitHub token",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "GITHUB_TOKEN",
            description: "Classic and fine-grained GitHub personal access tokens.",
            regex: Matcher::ecma(
                r"\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{20,255})\b",
                "g",
            ),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "gitlab-token",
            name: "GitLab token",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "GITLAB_TOKEN",
            description: "GitLab personal and project access tokens.",
            regex: Matcher::ecma(r"\bglpat-[A-Za-z0-9_-]{20,255}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "npm-token",
            name: "npm token",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "NPM_TOKEN",
            description: "npm automation and publish tokens.",
            regex: Matcher::ecma(r"\bnpm_[A-Za-z0-9]{36}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "pypi-token",
            name: "PyPI token",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "PYPI_TOKEN",
            description: "PyPI upload tokens.",
            regex: Matcher::ecma(r"\bpypi-[A-Za-z0-9_-]{50,}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "openai-key",
            name: "OpenAI API key",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "OPENAI_KEY",
            description: "OpenAI project, service-account, and legacy API keys.",
            regex: Matcher::ecma(r"\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "anthropic-key",
            name: "Anthropic API key",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "ANTHROPIC_KEY",
            description: "Anthropic API keys.",
            regex: Matcher::ecma(r"\bsk-ant-[A-Za-z0-9_-]{20,}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "stripe-key",
            name: "Stripe secret key",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "STRIPE_KEY",
            description: "Stripe live and test secret or restricted keys.",
            regex: Matcher::ecma(r"\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "google-api-key",
            name: "Google API key",
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            preference: PreferenceKey::CloudCredentials,
            placeholder: "GOOGLE_API_KEY",
            description: "Google Cloud and Firebase API keys.",
            regex: Matcher::ecma(r"\bAIza[0-9A-Za-z_-]{35}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "slack-token",
            name: "Slack token",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "SLACK_TOKEN",
            description: "Slack bot, app, user, and webhook tokens.",
            regex: Matcher::ecma(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "slack-webhook",
            name: "Slack webhook URL",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "SLACK_WEBHOOK",
            description: "Slack incoming webhook URLs.",
            regex: Matcher::ecma(
                r"https://hooks\.slack\.com/services/T[A-Z0-9]+/B[A-Z0-9]+/[A-Za-z0-9]+",
                "g",
            ),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "sendgrid-key",
            name: "SendGrid API key",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "SENDGRID_KEY",
            description: "SendGrid API keys.",
            regex: Matcher::ecma(r"\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "jwt",
            name: "JSON Web Token",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ApiKeys,
            placeholder: "JWT",
            description: "Three-part JWT values, including bearer and session tokens.",
            regex: Matcher::ecma(
                r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b",
                "g",
            ),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "bearer-token",
            name: "Bearer token",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::BearerTokens,
            placeholder: "BEARER_TOKEN",
            description: "Tokens following an Authorization: Bearer header.",
            regex: Matcher::ecma(r"\bBearer\s+([A-Za-z0-9\-._~+/]{12,}=*)", "gi"),
            value_groups: &[1],
            min_value_length: 4,
        },
        SecretPattern {
            id: "basic-auth",
            name: "Basic auth credentials",
            category: SecretCategory::Token,
            severity: SecretSeverity::High,
            preference: PreferenceKey::BearerTokens,
            placeholder: "BASIC_AUTH",
            description: "Base64 credentials following Authorization: Basic.",
            regex: Matcher::ecma(r"\bAuthorization\s*:\s*Basic\s+([A-Za-z0-9+/=]{8,})", "gi"),
            value_groups: &[1],
            min_value_length: 4,
        },
        SecretPattern {
            id: "azure-account-key",
            name: "Azure storage account key",
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            preference: PreferenceKey::CloudCredentials,
            placeholder: "AZURE_ACCOUNT_KEY",
            description: "AccountKey values in Azure Storage connection strings.",
            regex: Matcher::ecma(r"\bAccountKey=([A-Za-z0-9+/=]{20,})", "gi"),
            value_groups: &[1],
            min_value_length: 4,
        },
        SecretPattern {
            id: "digitalocean-token",
            name: "DigitalOcean token",
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            preference: PreferenceKey::CloudCredentials,
            placeholder: "DIGITALOCEAN_TOKEN",
            description: "DigitalOcean personal access tokens.",
            regex: Matcher::ecma(r"\bdop_v1_[a-f0-9]{64}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "heroku-key",
            name: "Heroku API key",
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            preference: PreferenceKey::CloudCredentials,
            placeholder: "HEROKU_KEY",
            description: "Heroku API keys.",
            regex: Matcher::ecma(r"\bHRKU-[A-Za-z0-9_-]{20,}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "twilio-key",
            name: "Twilio API key",
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            preference: PreferenceKey::CloudCredentials,
            placeholder: "TWILIO_KEY",
            description: "Twilio API key SIDs.",
            regex: Matcher::ecma(r"\bSK[0-9a-fA-F]{32}\b", "g"),
            value_groups: &[],
            min_value_length: 4,
        },
        SecretPattern {
            id: "connection-password",
            name: "Connection string password",
            category: SecretCategory::Connection,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ConnectionStrings,
            placeholder: "DB_PASSWORD",
            description: "Passwords embedded in database and message-broker connection URLs.",
            regex: Matcher::ecma(
                r"\b((?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver|clickhouse|ftp|sftp)://[^\s:@/]+:)([^\s@/]+)(@)",
                "g",
            ),
            value_groups: &[2],
            min_value_length: 4,
        },
        SecretPattern {
            id: "url-password",
            name: "URL password",
            category: SecretCategory::Connection,
            severity: SecretSeverity::High,
            preference: PreferenceKey::ConnectionStrings,
            placeholder: "URL_PASSWORD",
            description: "Passwords embedded in HTTP or HTTPS URLs.",
            regex: Matcher::ecma(r"\b(https?://[^\s:@/]+:)([^\s@/]+)(@)", "g"),
            value_groups: &[2],
            min_value_length: 4,
        },
        SecretPattern {
            id: "password-assignment",
            name: "Password assignment",
            category: SecretCategory::Password,
            severity: SecretSeverity::High,
            preference: PreferenceKey::Passwords,
            placeholder: "PASSWORD",
            description: "Password, passphrase, and secret values assigned in config or logs.",
            regex: Matcher::ecma(
                r#"(?<![A-Za-z0-9])(?:password|passwd|pwd|passphrase|secret|client_secret|api_secret|auth_token|access_token|refresh_token)\b["']?\s*[:=]\s*(?:"([^"\n]{3,200})"|'([^'\n]{3,200})'|([^\s,;)\]}]{3,200}))"#,
                "gi",
            ),
            value_groups: &[1, 2, 3],
            min_value_length: 4,
        },
        SecretPattern {
            id: "generic-assignment",
            name: "API key or token assignment",
            category: SecretCategory::Generic,
            severity: SecretSeverity::Medium,
            preference: PreferenceKey::ApiKeys,
            placeholder: "API_KEY",
            description: "Generic api_key, access_key, token, and secret_key assignments.",
            regex: Matcher::ecma(
                r#"(?<![A-Za-z0-9])(?:api[_-]?key|apikey|access[_-]?key|secret[_-]?key|auth[_-]?token|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|token)\b["']?\s*[:=]\s*(?:"([^"\n]{12,300})"|'([^'\n]{12,300})'|([A-Za-z0-9_\-./+=]{12,300}))"#,
                "gi",
            ),
            value_groups: &[1, 2, 3],
            min_value_length: 4,
        },
        SecretPattern {
            id: "high-entropy-assignment",
            name: "High-entropy secret",
            category: SecretCategory::Generic,
            severity: SecretSeverity::Medium,
            preference: PreferenceKey::HighEntropy,
            placeholder: "HIGH_ENTROPY_SECRET",
            description: "Long quoted values assigned to key, salt, hash, or credential fields.",
            regex: Matcher::ecma(
                r#"(?<![A-Za-z0-9])(?:key|salt|hash|signature|credential|passphrase)\b["']?\s*[:=]\s*["']([A-Za-z0-9+/=_\-]{32,300})["']"#,
                "gi",
            ),
            value_groups: &[1],
            min_value_length: 4,
        },
        SecretPattern {
            id: "email",
            name: "Email address",
            category: SecretCategory::Email,
            severity: SecretSeverity::Low,
            preference: PreferenceKey::Emails,
            placeholder: "EMAIL",
            description: "Email addresses, including addresses in headers and user fields.",
            regex: Matcher::ecma(
                r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}\b",
                "g",
            ),
            value_groups: &[],
            min_value_length: 6,
        },
    ]
});

/// The built-in detector table, in priority order.
pub fn secret_patterns() -> &'static [SecretPattern] {
    &PATTERNS
}

fn preference_enabled(preferences: &RedactionPreferences, key: PreferenceKey) -> bool {
    match key {
        PreferenceKey::Emails => preferences.emails,
        PreferenceKey::Passwords => preferences.passwords,
        PreferenceKey::ApiKeys => preferences.api_keys,
        PreferenceKey::BearerTokens => preferences.bearer_tokens,
        PreferenceKey::PrivateKeys => preferences.private_keys,
        PreferenceKey::ConnectionStrings => preferences.connection_strings,
        PreferenceKey::CloudCredentials => preferences.cloud_credentials,
        PreferenceKey::HighEntropy => preferences.high_entropy,
    }
}

fn pattern_priority(pattern_id: &str) -> usize {
    PATTERNS
        .iter()
        .position(|pattern| pattern.id == pattern_id)
        .unwrap_or(1_000)
}

static PLACEHOLDER_LIST_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::ecma(
        r"^(?:null|undefined|none|nil|true|false|changeme|change_me|example|placeholder|redacted|secret)$",
        "i",
    )
});
static PLACEHOLDER_MASK_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::ecma(r"^[*x•._-]{3,}$", "i"));
static PLACEHOLDER_BRACKET_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::ecma(r"^\[(?:redacted|hidden|masked|secret)[^\]]*\]$", "i"));
static PLACEHOLDER_DOLLAR_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::ecma(r"^\$\{?[A-Z0-9_]+\}?$", ""));
static PLACEHOLDER_ANGLE_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::ecma(r"^<[^>]+>$", ""));
static PLACEHOLDER_PERCENT_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::ecma(r"^%[A-Z0-9_]+%$", ""));
static PLACEHOLDER_ENV_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::ecma(
        r"(?:process\.env|os\.environ|os\.getenv|env\(|secrets\.)",
        "i",
    )
});

/// `isPlaceholderValue` from `lib/utils.ts`.
pub fn is_placeholder_value(value: &str) -> bool {
    let mut normalized = js::trim(value);
    let is_quote = |character: char| matches!(character, '"' | '\'' | '`');
    if let Some(rest) = normalized.strip_prefix(is_quote) {
        normalized = rest;
    }
    if let Some(rest) = normalized.strip_suffix(is_quote) {
        normalized = rest;
    }
    if normalized.is_empty() {
        return true;
    }
    PLACEHOLDER_LIST_RE.is_match(normalized)
        || PLACEHOLDER_MASK_RE.is_match(normalized)
        || PLACEHOLDER_BRACKET_RE.is_match(normalized)
        || PLACEHOLDER_DOLLAR_RE.is_match(normalized)
        || PLACEHOLDER_ANGLE_RE.is_match(normalized)
        || PLACEHOLDER_PERCENT_RE.is_match(normalized)
        || PLACEHOLDER_ENV_RE.is_match(normalized)
}

/// `maskValue` from `lib/utils.ts`.
pub fn mask_value(value: &str) -> String {
    let compact: String = value
        .chars()
        .filter(|character| !js::is_whitespace(*character))
        .collect();
    let length = js::utf16_len(&compact);
    if length <= 6 {
        return "•".repeat(length.max(4));
    }
    let head = js::slice_utf16_lossy(&compact, 0, 4);
    let tail = js::slice_utf16_lossy(&compact, length - 2, length);
    let bullets = (length - 6).clamp(4, 14);
    format!("{head}{}{tail}", "•".repeat(bullets))
}

/// `maskEmail` from `lib/utils.ts`.
pub fn mask_email(value: &str) -> String {
    let mut parts = value.split('@');
    let local = parts.next().unwrap_or("");
    let Some(domain) = parts.next() else {
        return mask_value(value);
    };
    let local_length = js::utf16_len(local);
    let visible_count = local_length.min(2);
    let visible = js::slice_utf16_lossy(local, 0, visible_count);
    let bullets = (local_length - visible_count).clamp(3, 8);
    format!("{visible}{}@{domain}", "•".repeat(bullets))
}

fn placeholder_for_custom(name: &str) -> String {
    let mut filtered = String::new();
    let mut previous_underscore = false;
    for character in name.to_uppercase().chars() {
        if character.is_ascii_uppercase() || character.is_ascii_digit() {
            filtered.push(character);
            previous_underscore = false;
        } else if !previous_underscore {
            filtered.push('_');
            previous_underscore = true;
        }
    }
    let sliced: String = filtered
        .trim_matches('_')
        .chars()
        .take(32)
        .collect::<String>();
    format!(
        "CUSTOM_{}",
        if sliced.is_empty() {
            "PATTERN"
        } else {
            &sliced
        }
    )
}

/// `isPotentiallyUnsafePattern` from `lib/secrets.ts`.
pub fn is_potentially_unsafe_pattern(pattern: &str) -> bool {
    static NESTED_REPEAT_RE: LazyLock<Matcher> =
        LazyLock::new(|| Matcher::rust(r"\([^()]*[+*][^()]*\)\s*(?:[+*]|\{\d*,?\d*\})", false));
    static ALTERNATION_REPEAT_RE: LazyLock<Matcher> =
        LazyLock::new(|| Matcher::rust(r"\([^()]*\|[^()]*\)\s*[+*]", false));
    static HUGE_REPEAT_RE: LazyLock<Matcher> =
        LazyLock::new(|| Matcher::rust(r"\{\d{4,}(?:,\d*)?\}", false));
    static BACKREFERENCE_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"\\[1-9]", false));

    js::utf16_len(pattern) > 300
        || HUGE_REPEAT_RE.is_match(pattern)
        || NESTED_REPEAT_RE.is_match(pattern)
        || ALTERNATION_REPEAT_RE.is_match(pattern)
        || BACKREFERENCE_RE.is_match(pattern)
}

/// `validateCustomPattern` from `lib/secrets.ts`.
///
/// Returns the normalized flags on success. Regex syntax errors come from the
/// Rust ECMAScript engine, so their wording differs from V8's; the validity
/// outcome is the same.
pub fn validate_custom_pattern(pattern: &str, flags: &str) -> Result<String, String> {
    let source = js::trim(pattern);
    if source.is_empty() {
        return Err("Pattern cannot be empty.".to_string());
    }
    if js::utf16_len(source) > 300 {
        return Err("Pattern must be 300 characters or fewer.".to_string());
    }
    if !flags.chars().all(|flag| "gimsuy".contains(flag)) {
        return Err("Flags may only contain g, i, m, s, u, or y.".to_string());
    }
    if is_potentially_unsafe_pattern(source) {
        return Err(
            "This pattern contains nested quantifiers that can freeze the browser. Simplify it."
                .to_string(),
        );
    }
    let mut normalized = String::new();
    for flag in flags.chars().filter(|flag| *flag != 'y').chain(['g']) {
        if !normalized.contains(flag) {
            normalized.push(flag);
        }
    }
    let regex = Matcher::try_ecma(source, &normalized)?;
    if let Some(matched) = regex.find("") {
        if matched.range().is_empty() {
            return Err("Pattern must not match an empty string.".to_string());
        }
    }
    Ok(normalized)
}

/// Result of `testCustomPattern` from `lib/secrets.ts`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CustomPatternTest {
    pub ok: bool,
    pub error: Option<String>,
    pub matches: Vec<String>,
}

/// Test a custom pattern against a sample.
pub fn test_custom_pattern(pattern: &str, flags: &str, sample: &str) -> CustomPatternTest {
    let normalized = match validate_custom_pattern(pattern, flags) {
        Ok(flags) => flags,
        Err(error) => {
            return CustomPatternTest {
                ok: false,
                error: Some(error),
                matches: Vec::new(),
            };
        }
    };
    if js::trim(sample).is_empty() {
        return CustomPatternTest {
            ok: true,
            error: None,
            matches: Vec::new(),
        };
    }
    let regex = match Matcher::try_ecma(js::trim(pattern), &normalized) {
        Ok(regex) => regex,
        Err(error) => {
            return CustomPatternTest {
                ok: false,
                error: Some(error),
                matches: Vec::new(),
            };
        }
    };
    let matches = regex
        .captures_iter(sample)
        .filter(|matched| !matched.range().is_empty())
        .take(20)
        .map(|matched| js::truncate(matched.as_str(), 120))
        .collect();
    CustomPatternTest {
        ok: true,
        error: None,
        matches,
    }
}

fn pick_group<'t>(
    matched: &crate::matcher::MatchInfo<'t>,
    groups: &[usize],
) -> Option<(&'t str, Range<usize>)> {
    for &group in groups {
        let Some(value) = matched.group(group) else {
            continue;
        };
        if value.is_empty() {
            continue;
        }
        if let Some(range) = matched.group_range(group) {
            return Some((value, range));
        }
    }
    None
}

#[allow(clippy::too_many_arguments)]
fn collect_matches(
    section: &LogSection,
    resolver: &js::PositionResolver<'_>,
    pattern_id: &str,
    pattern_name: &str,
    category: SecretCategory,
    severity: SecretSeverity,
    placeholder: &str,
    custom: bool,
    regex: &Matcher,
    value_groups: &[usize],
    min_value_length: usize,
    section_matches: &mut Vec<SecretMatch>,
    issues: &mut Vec<String>,
) {
    const PER_PATTERN_LIMIT: usize = 600;
    const PER_SECTION_LIMIT: usize = 2_000;

    let mut guard = 0;
    for matched in regex.captures_iter(&section.content) {
        guard += 1;
        if guard > PER_PATTERN_LIMIT {
            issues.push(format!(
                "Stopped scanning “{}” after {PER_PATTERN_LIMIT} matches.",
                section.name
            ));
            break;
        }
        if section_matches.len() >= PER_SECTION_LIMIT {
            issues.push(format!(
                "“{}” contains a very large number of matches; only the first 2,000 are shown.",
                section.name
            ));
            break;
        }
        if matched.range().is_empty() {
            continue;
        }
        let Some((value, range)) = pick_group(&matched, value_groups) else {
            continue;
        };
        if js::utf16_len(js::trim(value)) < min_value_length {
            continue;
        }
        if is_placeholder_value(value) {
            continue;
        }
        let start = resolver.utf16_offset(range.start);
        let end = resolver.utf16_offset(range.end);
        let (line, column) = resolver.position(range.start);
        let masked = match category {
            SecretCategory::PrivateKey => "•••••• PRIVATE KEY BLOCK ••••••".to_string(),
            SecretCategory::Email => mask_email(value),
            _ => mask_value(value),
        };
        section_matches.push(SecretMatch {
            id: format!("{}:s:{}:{}:{}", section.id, pattern_id, start, end),
            pattern_id: pattern_id.to_string(),
            pattern_name: pattern_name.to_string(),
            category,
            severity,
            section_id: section.id.clone(),
            start,
            end,
            value: value.to_string(),
            line,
            column,
            masked,
            placeholder: format!("[REDACTED:{placeholder}]"),
            custom,
        });
    }
}

/// `scanSecrets` from `lib/secrets.ts`.
pub fn scan_secrets(
    sections: &[LogSection],
    preferences: &RedactionPreferences,
) -> SecretScanResult {
    let mut candidates: Vec<SecretMatch> = Vec::new();
    let mut issues: Vec<String> = Vec::new();
    let mut by_category: IndexMap<String, usize> = IndexMap::new();

    for section in sections {
        if section.content.is_empty() {
            continue;
        }
        let resolver = js::PositionResolver::new(&section.content);
        let mut section_matches: Vec<SecretMatch> = Vec::new();

        for pattern in PATTERNS.iter() {
            if !preference_enabled(preferences, pattern.preference) {
                continue;
            }
            collect_matches(
                section,
                &resolver,
                pattern.id,
                pattern.name,
                pattern.category,
                pattern.severity,
                pattern.placeholder,
                false,
                &pattern.regex,
                pattern.value_groups(),
                pattern.min_value_length,
                &mut section_matches,
                &mut issues,
            );
        }

        for custom in &preferences.custom_patterns {
            if !custom.enabled {
                continue;
            }
            let normalized = match validate_custom_pattern(&custom.pattern, &custom.flags) {
                Ok(flags) => flags,
                Err(error) => {
                    issues.push(format!(
                        "Custom pattern “{}” is invalid and was skipped: {error}",
                        custom.name
                    ));
                    continue;
                }
            };
            let regex = match Matcher::try_ecma(&custom.pattern, &normalized) {
                Ok(regex) => regex,
                Err(_) => {
                    issues.push(format!(
                        "Custom pattern “{}” could not be compiled.",
                        custom.name
                    ));
                    continue;
                }
            };
            let name = if custom.name.is_empty() {
                "Custom pattern"
            } else {
                &custom.name
            };
            collect_matches(
                section,
                &resolver,
                &format!("custom-{}", custom.id),
                name,
                SecretCategory::Custom,
                SecretSeverity::Medium,
                &placeholder_for_custom(&custom.name),
                true,
                &regex,
                &[0],
                3,
                &mut section_matches,
                &mut issues,
            );
        }

        // Resolve overlaps by pattern priority, then by earliest and longest match.
        let mut sorted = section_matches;
        sorted.sort_by(|a, b| {
            pattern_priority(&a.pattern_id)
                .cmp(&pattern_priority(&b.pattern_id))
                .then_with(|| a.start.cmp(&b.start))
                .then_with(|| b.end.cmp(&a.end))
        });
        let mut accepted: Vec<SecretMatch> = Vec::new();
        for candidate in sorted {
            let overlaps = accepted
                .iter()
                .any(|existing| candidate.start < existing.end && candidate.end > existing.start);
            if !overlaps {
                accepted.push(candidate);
            }
        }
        accepted.sort_by_key(|matched| matched.start);

        for matched in accepted {
            by_category
                .entry(secret_category_key(matched.category).to_string())
                .and_modify(|count| *count += 1)
                .or_insert(1);
            candidates.push(matched);
        }
    }

    let mut by_section: BTreeMap<String, Vec<SecretMatch>> = BTreeMap::new();
    for matched in &candidates {
        by_section
            .entry(matched.section_id.clone())
            .or_default()
            .push(matched.clone());
    }

    let mut seen = HashSet::new();
    issues.retain(|issue| seen.insert(issue.clone()));

    SecretScanResult {
        total: candidates.len(),
        matches: candidates,
        by_section,
        by_category,
        issues,
    }
}

fn secret_category_key(category: SecretCategory) -> &'static str {
    match category {
        SecretCategory::Cloud => "cloud",
        SecretCategory::Token => "token",
        SecretCategory::Password => "password",
        SecretCategory::PrivateKey => "private_key",
        SecretCategory::Email => "email",
        SecretCategory::Connection => "connection",
        SecretCategory::Generic => "generic",
        SecretCategory::Custom => "custom",
    }
}

/// `describeSecretMatch` from `lib/secrets.ts`.
pub fn describe_secret_match(matched: &SecretMatch) -> String {
    format!(
        "{} · {}",
        matched.pattern_name,
        js::first_line(&matched.value)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn preferences() -> RedactionPreferences {
        RedactionPreferences {
            emails: true,
            passwords: true,
            api_keys: true,
            bearer_tokens: true,
            private_keys: true,
            connection_strings: true,
            cloud_credentials: true,
            high_entropy: true,
            custom_patterns: Vec::new(),
        }
    }

    fn section(content: &str) -> LogSection {
        LogSection {
            id: "sec-1".to_string(),
            name: "app.log".to_string(),
            source: crate::types::LogSource::Paste,
            content: content.to_string(),
            created_at: "2026-11-24T09:42:30.000Z".to_string(),
            file_name: None,
            bytes: content.len(),
        }
    }

    #[test]
    fn detects_every_family_in_the_reference_section() {
        let content = "2026-11-24T09:41:06.010Z ERROR [api] Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzEyMyJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c\nAWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE\npostgres://app_user:SupabaseDevPass123@db.internal:5432/orders\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC\n-----END PRIVATE KEY-----\nuser@example.com";
        let result = scan_secrets(&[section(content)], &preferences());
        for category in [
            SecretCategory::Token,
            SecretCategory::Cloud,
            SecretCategory::PrivateKey,
            SecretCategory::Email,
            SecretCategory::Connection,
        ] {
            assert!(
                result
                    .matches
                    .iter()
                    .any(|matched| matched.category == category),
                "missing {category:?}"
            );
        }
    }

    #[test]
    fn respects_disabled_preferences() {
        let mut preferences = preferences();
        preferences.emails = false;
        let result = scan_secrets(&[section("user@example.com")], &preferences);
        assert!(!result
            .matches
            .iter()
            .any(|matched| matched.category == SecretCategory::Email));
    }

    #[test]
    fn returns_empty_for_empty_input() {
        let result = scan_secrets(&[], &preferences());
        assert!(result.matches.is_empty());
        assert_eq!(result.total, 0);
        assert!(result.by_section.is_empty());
    }

    #[test]
    fn validates_custom_patterns() {
        assert_eq!(validate_custom_pattern("ERROR", "gi").unwrap(), "gi");
        assert_eq!(validate_custom_pattern("x", "yy").unwrap(), "g");
        assert!(validate_custom_pattern("", "g").is_err());
        assert!(validate_custom_pattern("x", "z").is_err());
        assert!(validate_custom_pattern("(a+)+$", "g").is_err());
        assert!(validate_custom_pattern("a*", "g").is_err());
        assert!(validate_custom_pattern(&"a".repeat(301), "g").is_err());
    }

    #[test]
    fn masks_values_like_typescript() {
        assert_eq!(mask_value("AKIAIOSFODNN7EXAMPLE"), "AKIA••••••••••••••LE");
        assert_eq!(mask_value("short"), "•••••");
        assert_eq!(mask_email("person@example.com"), "pe••••@example.com");
    }

    #[test]
    fn recognizes_placeholder_values() {
        for value in [
            "",
            "null",
            "changeme",
            "[REDACTED]",
            "<secret>",
            "${TOKEN}",
            "%ENV%",
            "process.env.X",
            "****",
        ] {
            assert!(is_placeholder_value(value), "{value:?}");
        }
        assert!(!is_placeholder_value("AKIAIOSFODNN7EXAMPLE"));
    }

    #[test]
    fn caps_matches_per_section_at_two_thousand() {
        let mut lines = Vec::new();
        for index in 0..605 {
            lines.push(format!("user{index}@example.com"));
            lines.push(format!("AKIA{index:016X}"));
            lines.push(format!("ghp_{index:0>36}"));
            lines.push(format!("npm_{index:0>36}"));
        }
        let content = lines.join("\n");
        let result = scan_secrets(&[section(&content)], &preferences());
        assert_eq!(result.matches.len(), 2_000);
        assert!(result
            .issues
            .iter()
            .any(|issue| issue.contains("very large number of matches")));
        assert!(result
            .issues
            .iter()
            .any(|issue| issue.starts_with("Stopped scanning")));
    }

    #[test]
    fn rejects_redos_shaped_custom_patterns() {
        for pattern in ["(a+)+$", "(a|b)+", "a{1000}", "(a)\\1", "(x*)*y"] {
            assert!(is_potentially_unsafe_pattern(pattern), "{pattern}");
        }
        for pattern in ["DEV-[0-9]{4}", "(?<=a)b", "[A-Z]{2,4}", "error: \\w+"] {
            assert!(!is_potentially_unsafe_pattern(pattern), "{pattern}");
        }
    }

    #[test]
    fn custom_pattern_errors_do_not_contain_the_sample() {
        let result = test_custom_pattern("(", "g", "sk-super-secret-value");
        assert!(!result.ok);
        assert!(!result
            .error
            .unwrap_or_default()
            .contains("sk-super-secret-value"));
    }

    #[test]
    fn debug_output_does_not_leak_secret_values() {
        let result = scan_secrets(&[section("password = hunter2")], &preferences());
        assert!(!result.matches.is_empty());
        let debug = format!("{result:?}");
        assert!(!debug.contains("hunter2"), "{debug}");
        assert!(debug.contains("<redacted>"));
    }

    #[test]
    fn tests_custom_patterns_without_leaking_values() {
        let result = test_custom_pattern(r"sk-[A-Za-z0-9]+", "g", "sk-abc123");
        assert!(result.ok);
        assert_eq!(result.matches, vec!["sk-abc123"]);
        let invalid = test_custom_pattern("(", "g", "x");
        assert!(!invalid.ok);
        assert!(invalid.error.is_some());
        assert!(invalid.matches.is_empty());
    }
}
