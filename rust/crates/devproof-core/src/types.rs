//! Shared data structures, mirrored from `lib/types.ts`.
//!
//! Every struct uses camelCase JSON field names and every enum uses the exact
//! string values used by the TypeScript implementation. Optional TypeScript
//! properties (`field?: T`) become `Option<T>` with
//! `skip_serializing_if = "Option::is_none"`, matching `JSON.stringify`'s
//! omission of `undefined`. Nullable properties (`field: T | null`) stay
//! `Option<T>` without the skip attribute, matching `null`.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Where a log section came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogSource {
    Paste,
    Upload,
}

/// A single level of a log line.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Fatal,
    Error,
    Warn,
    Info,
    Debug,
    Trace,
    Unknown,
}

impl LogLevel {
    /// All levels in the order used by the UI and by `LevelCounts`.
    pub const ALL: [LogLevel; 7] = [
        LogLevel::Fatal,
        LogLevel::Error,
        LogLevel::Warn,
        LogLevel::Info,
        LogLevel::Debug,
        LogLevel::Trace,
        LogLevel::Unknown,
    ];

    /// The JSON/UI string for this level.
    pub const fn as_str(self) -> &'static str {
        match self {
            LogLevel::Fatal => "fatal",
            LogLevel::Error => "error",
            LogLevel::Warn => "warn",
            LogLevel::Info => "info",
            LogLevel::Debug => "debug",
            LogLevel::Trace => "trace",
            LogLevel::Unknown => "unknown",
        }
    }
}

/// A log section supplied by the user.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSection {
    pub id: String,
    pub name: String,
    pub source: LogSource,
    pub content: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    pub bytes: usize,
}

/// Language inferred for a stack frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StackLanguage {
    Javascript,
    Python,
    Java,
    Dotnet,
    Go,
    Ruby,
    Generic,
}

/// One recognized stack frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackFrame {
    pub id: String,
    pub section_id: String,
    pub line: usize,
    pub raw: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub function_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_number: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<usize>,
    pub language: StackLanguage,
}

/// Severity of an error finding. The TypeScript contract also allows
/// `critical`, even though the analyzer currently emits only `error`/`fatal`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FindingLevel {
    Error,
    Fatal,
    Critical,
}

/// One detected error line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorFinding {
    pub id: String,
    pub section_id: String,
    pub section_name: String,
    pub line: usize,
    pub level: FindingLevel,
    pub message: String,
    pub raw: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exception_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
    pub frame_count: usize,
}

/// One detected warning line.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarningFinding {
    pub id: String,
    pub section_id: String,
    pub section_name: String,
    pub line: usize,
    pub message: String,
    pub raw: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<String>,
}

/// Timestamp format recognized by the analyzer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TimestampFormat {
    Iso,
    DateTime,
    Time,
    Syslog,
    Bracketed,
}

/// One timestamp occurrence.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimestampFinding {
    pub id: String,
    pub section_id: String,
    pub line: usize,
    pub value: String,
    pub format: TimestampFormat,
}

/// Where a file reference was found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum FileReferenceSource {
    StackFrame,
    LogText,
}

/// A file mentioned by a stack frame or by log text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileReference {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<usize>,
    pub occurrences: usize,
    pub section_ids: Vec<String>,
    pub source: FileReferenceSource,
}

/// One occurrence of a repeated error.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatedOccurrence {
    pub section_id: String,
    pub line: usize,
}

/// Errors grouped by normalized message.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatedGroup {
    pub key: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exception_type: Option<String>,
    pub level: LogLevel,
    pub count: usize,
    pub occurrences: Vec<RepeatedOccurrence>,
}

/// Whether related context came before or after a finding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RelatedRelation {
    Before,
    After,
}

/// A nearby non-finding line kept as context.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelatedEntry {
    pub section_id: String,
    pub line: usize,
    pub text: String,
    pub level: LogLevel,
    pub relation: RelatedRelation,
}

/// Counts per log level. Always serializes every level, like
/// `emptyLevels()` in the TypeScript implementation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct LevelCounts {
    pub fatal: usize,
    pub error: usize,
    pub warn: usize,
    pub info: usize,
    pub debug: usize,
    pub trace: usize,
    pub unknown: usize,
}

impl LevelCounts {
    /// Read the count for one level.
    pub fn get(&self, level: LogLevel) -> usize {
        match level {
            LogLevel::Fatal => self.fatal,
            LogLevel::Error => self.error,
            LogLevel::Warn => self.warn,
            LogLevel::Info => self.info,
            LogLevel::Debug => self.debug,
            LogLevel::Trace => self.trace,
            LogLevel::Unknown => self.unknown,
        }
    }

    /// Increment one level by one.
    pub fn increment(&mut self, level: LogLevel) {
        self[level] += 1;
    }
}

impl std::ops::Index<LogLevel> for LevelCounts {
    type Output = usize;

    fn index(&self, level: LogLevel) -> &Self::Output {
        match level {
            LogLevel::Fatal => &self.fatal,
            LogLevel::Error => &self.error,
            LogLevel::Warn => &self.warn,
            LogLevel::Info => &self.info,
            LogLevel::Debug => &self.debug,
            LogLevel::Trace => &self.trace,
            LogLevel::Unknown => &self.unknown,
        }
    }
}

impl std::ops::IndexMut<LogLevel> for LevelCounts {
    fn index_mut(&mut self, level: LogLevel) -> &mut Self::Output {
        match level {
            LogLevel::Fatal => &mut self.fatal,
            LogLevel::Error => &mut self.error,
            LogLevel::Warn => &mut self.warn,
            LogLevel::Info => &mut self.info,
            LogLevel::Debug => &mut self.debug,
            LogLevel::Trace => &mut self.trace,
            LogLevel::Unknown => &mut self.unknown,
        }
    }
}

/// Per-section analysis counters.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SectionAnalysis {
    pub section_id: String,
    pub name: String,
    pub line_count: usize,
    pub bytes: usize,
    pub error_count: usize,
    pub warning_count: usize,
    pub timestamp_count: usize,
    pub frame_count: usize,
    pub levels: LevelCounts,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exception_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack_trace: Option<String>,
}

/// The complete analysis result for all supplied sections.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisResult {
    pub version: u8,
    pub analyzed_at: String,
    pub signature: String,
    pub total_lines: usize,
    pub total_bytes: usize,
    pub sections: Vec<SectionAnalysis>,
    pub errors: Vec<ErrorFinding>,
    pub warnings: Vec<WarningFinding>,
    pub frames: Vec<StackFrame>,
    pub files: Vec<FileReference>,
    pub timestamps: Vec<TimestampFinding>,
    pub repeated: Vec<RepeatedGroup>,
    pub related: Vec<RelatedEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub primary_error_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack_trace: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exception_type: Option<String>,
    pub log_levels: LevelCounts,
    pub truncated: bool,
    pub notes: Vec<String>,
}

impl std::fmt::Debug for SecretMatch {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("SecretMatch")
            .field("id", &self.id)
            .field("pattern_id", &self.pattern_id)
            .field("pattern_name", &self.pattern_name)
            .field("category", &self.category)
            .field("severity", &self.severity)
            .field("section_id", &self.section_id)
            .field("start", &self.start)
            .field("end", &self.end)
            .field("value", &"<redacted>")
            .field("line", &self.line)
            .field("column", &self.column)
            .field("masked", &self.masked)
            .field("placeholder", &self.placeholder)
            .field("custom", &self.custom)
            .finish()
    }
}

/// Category of a detected secret.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SecretCategory {
    Cloud,
    Token,
    Password,
    PrivateKey,
    Email,
    Connection,
    Generic,
    Custom,
}

/// Confidence/impact of a detected secret.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SecretSeverity {
    High,
    Medium,
    Low,
}

/// One secret detection.
///
/// `Debug` is implemented manually and never prints the detected value, so a
/// secret cannot leak through logging or panic messages. JSON serialization
/// still includes it because the persisted contract requires it.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretMatch {
    pub id: String,
    pub pattern_id: String,
    pub pattern_name: String,
    pub category: SecretCategory,
    pub severity: SecretSeverity,
    pub section_id: String,
    pub start: usize,
    pub end: usize,
    pub value: String,
    pub line: usize,
    pub column: usize,
    pub masked: String,
    pub placeholder: String,
    pub custom: bool,
}

/// Result of scanning sections for secrets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretScanResult {
    pub matches: Vec<SecretMatch>,
    pub by_section: BTreeMap<String, Vec<SecretMatch>>,
    pub total: usize,
    pub by_category: IndexMap<String, usize>,
    pub issues: Vec<String>,
}

/// User decision for one detected secret.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RedactionDecision {
    Redact,
    Keep,
}

/// One placeholder and how often it was used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlaceholderCount {
    pub placeholder: String,
    pub count: usize,
}

/// Aggregate redaction information for a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactionSummary {
    pub detected: usize,
    pub redacted: usize,
    pub kept: usize,
    pub by_category: IndexMap<String, usize>,
    pub placeholders: Vec<PlaceholderCount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_fields: Option<usize>,
}

/// A log section after redaction.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizedSection {
    pub section_id: String,
    pub name: String,
    pub content: String,
    pub redactions: usize,
}

/// Result of redacting every section.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactionResult {
    pub sections: Vec<SanitizedSection>,
    pub summary: RedactionSummary,
    pub sanitized_text: String,
}

/// A user-defined regex detector.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomPattern {
    pub id: String,
    pub name: String,
    pub pattern: String,
    pub flags: String,
    pub enabled: bool,
    pub created_at: String,
}

/// Which built-in detectors are enabled, plus custom patterns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedactionPreferences {
    pub emails: bool,
    pub passwords: bool,
    pub api_keys: bool,
    pub bearer_tokens: bool,
    pub private_keys: bool,
    pub connection_strings: bool,
    pub cloud_credentials: bool,
    pub high_entropy: bool,
    pub custom_patterns: Vec<CustomPattern>,
}

/// File-reading limits.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePreferences {
    pub max_file_size_mb: f64,
    pub max_total_size_mb: f64,
    pub max_sections: usize,
}

/// Theme selection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThemePreference {
    System,
    Light,
    Dark,
}

/// Persisted application settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub version: u8,
    pub theme: ThemePreference,
    pub redaction: RedactionPreferences,
    pub files: FilePreferences,
    pub show_line_numbers: bool,
}

/// Bug report categories.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BugCategory {
    Runtime,
    Build,
    Dependency,
    Database,
    Network,
    Authentication,
    Configuration,
    Testing,
    Performance,
    Unknown,
}

impl BugCategory {
    /// All categories, in the order of `BUG_CATEGORIES` in TypeScript.
    pub const ALL: [BugCategory; 10] = [
        BugCategory::Runtime,
        BugCategory::Build,
        BugCategory::Dependency,
        BugCategory::Database,
        BugCategory::Network,
        BugCategory::Authentication,
        BugCategory::Configuration,
        BugCategory::Testing,
        BugCategory::Performance,
        BugCategory::Unknown,
    ];
}

/// Environment details for a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvironmentDetails {
    pub os: String,
    pub runtime: String,
    pub browser: String,
    pub app_version: String,
    pub deployment: String,
    pub dependencies: String,
}

/// Where a report came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSource {
    pub section_names: Vec<String>,
    pub analyzed_at: String,
    pub error_count: usize,
    pub warning_count: usize,
}

/// An editable bug report draft.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportDraft {
    pub version: u8,
    pub title: String,
    pub summary: String,
    pub category: BugCategory,
    pub error_message: String,
    pub stack_trace: String,
    pub reproduction_steps: Vec<String>,
    pub expected_behavior: String,
    pub actual_behavior: String,
    pub environment: EnvironmentDetails,
    pub notes: String,
    pub include_logs: bool,
    pub included_section_ids: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub source: ReportSource,
}

/// A redacted log attached to a shared report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SharedLog {
    pub name: String,
    pub content: String,
    pub redactions: usize,
}

/// The payload stored and served for a published report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedReportPayload {
    pub version: u8,
    pub report: ReportDraft,
    pub logs: Vec<SharedLog>,
    pub redaction_summary: RedactionSummary,
    pub shared_at: String,
}

/// A locally remembered share.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareRecord {
    pub id: String,
    pub url: String,
    pub title: String,
    pub created_at: String,
    pub expires_at: String,
    pub delete_token: String,
}

/// Everything persisted in the browser draft.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftState {
    pub sections: Vec<LogSection>,
    pub analysis: Option<AnalysisResult>,
    pub report: Option<ReportDraft>,
    pub decisions: BTreeMap<String, RedactionDecision>,
}

/// The API response returned after publishing a report.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareResponse {
    pub id: String,
    pub url: String,
    pub delete_token: String,
    pub created_at: String,
    pub expires_at: String,
    pub server_redactions: usize,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn level_counts_cover_every_level() {
        let mut counts = LevelCounts::default();
        for level in LogLevel::ALL {
            counts.increment(level);
            counts.increment(level);
        }
        for level in LogLevel::ALL {
            assert_eq!(counts.get(level), 2, "level {level:?}");
            assert_eq!(counts[level], 2, "index level {level:?}");
        }
        let value = serde_json::to_value(counts).unwrap();
        let object = value.as_object().unwrap();
        assert_eq!(object.len(), 7);
        for level in LogLevel::ALL {
            assert!(object.contains_key(level.as_str()));
        }
    }

    #[test]
    fn camel_case_field_names_match_the_contract() {
        let frame = StackFrame {
            id: "s:f:1".into(),
            section_id: "s".into(),
            line: 1,
            raw: "at foo (bar.ts:1:2)".into(),
            function_name: Some("foo".into()),
            file: Some("bar.ts".into()),
            line_number: Some(1),
            column: Some(2),
            language: StackLanguage::Javascript,
        };
        let value = serde_json::to_value(&frame).unwrap();
        assert_eq!(value["sectionId"], "s");
        assert_eq!(value["functionName"], "foo");
        assert_eq!(value["lineNumber"], 1);
        assert_eq!(value["language"], "javascript");
        assert!(value.get("section_id").is_none());
    }

    #[test]
    fn optional_fields_are_omitted_and_nullable_fields_are_null() {
        let section = LogSection {
            id: "s".into(),
            name: "app.log".into(),
            source: LogSource::Paste,
            content: "boom".into(),
            created_at: "2026-01-01T00:00:00.000Z".into(),
            file_name: None,
            bytes: 4,
        };
        let value = serde_json::to_value(&section).unwrap();
        assert!(value.get("fileName").is_none());

        let draft = DraftState {
            sections: vec![],
            analysis: None,
            report: None,
            decisions: BTreeMap::new(),
        };
        let value = serde_json::to_value(&draft).unwrap();
        assert!(value["analysis"].is_null());
        assert!(value["report"].is_null());
    }

    #[test]
    fn enum_values_match_the_typescript_strings() {
        let cases = [
            (serde_json::to_value(LogSource::Upload).unwrap(), "upload"),
            (serde_json::to_value(LogLevel::Warn).unwrap(), "warn"),
            (
                serde_json::to_value(StackLanguage::Dotnet).unwrap(),
                "dotnet",
            ),
            (
                serde_json::to_value(TimestampFormat::DateTime).unwrap(),
                "date-time",
            ),
            (
                serde_json::to_value(FileReferenceSource::StackFrame).unwrap(),
                "stack-frame",
            ),
            (
                serde_json::to_value(SecretCategory::PrivateKey).unwrap(),
                "private_key",
            ),
            (
                serde_json::to_value(SecretSeverity::Medium).unwrap(),
                "medium",
            ),
            (
                serde_json::to_value(RedactionDecision::Keep).unwrap(),
                "keep",
            ),
            (
                serde_json::to_value(ThemePreference::System).unwrap(),
                "system",
            ),
            (
                serde_json::to_value(BugCategory::Authentication).unwrap(),
                "authentication",
            ),
            (
                serde_json::to_value(FindingLevel::Critical).unwrap(),
                "critical",
            ),
            (
                serde_json::to_value(RelatedRelation::After).unwrap(),
                "after",
            ),
        ];
        for (actual, expected) in cases {
            assert_eq!(actual, serde_json::Value::String(expected.to_string()));
        }
    }

    #[test]
    fn bug_categories_match_the_typescript_order() {
        let labels: Vec<String> = BugCategory::ALL
            .iter()
            .map(|category| {
                serde_json::to_value(category)
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect();
        let expected = [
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
        ];
        assert_eq!(labels, expected.map(str::to_string));
    }
}
