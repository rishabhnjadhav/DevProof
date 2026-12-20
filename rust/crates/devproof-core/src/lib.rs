//! DevProof core.
//!
//! This crate mirrors the shared TypeScript contracts in `lib/types.ts` and,
//! over time, the pure analysis pipeline in `lib/`. It has no Node or browser
//! dependency so it can be reused by the napi-rs adapter, a WASM build, or a
//! CLI.
//!
//! Contract rule: JSON field names, enum values, optionality and array order
//! are part of DevProof's persisted and published report format. Changes to
//! them require a version bump and re-recorded fixtures.

pub mod analysis;
pub mod export;
pub mod js;
pub mod json;
pub mod matcher;
pub mod redact;
pub mod report;
pub mod secrets;
pub mod share;
#[cfg(feature = "store")]
pub mod store;
pub mod types;
pub mod validation;

pub use analysis::{
    analyze_logs, analyze_logs_at, format_stack_trace, normalize_repeated_message,
    summarize_analysis, ANALYSIS_MAX_ERRORS, ANALYSIS_MAX_FRAMES, ANALYSIS_MAX_LINES,
    ANALYSIS_MAX_RELATED, ANALYSIS_MAX_REPEATED, ANALYSIS_MAX_WARNINGS,
};
pub use export::{
    build_export, build_json, build_markdown, build_standalone_html, export_formats, included_logs,
    sanitize_report_fields, ExportFile, ExportFormat, ExportInput, SanitizedReportFields,
};
pub use json::{from_json, to_json, to_json_pretty};
pub use matcher::Matcher;
pub use redact::{
    count_decisions, effective_matches, is_redacted, redact_sections, redact_text, RedactedText,
};
pub use report::{
    build_summary, category_evidence_label, count_missing_required, create_report_draft,
    create_report_draft_at, environment_summary, get_report_readiness, infer_category,
    missing_environment_fields, suggest_title, CategoryEvidence, ReadinessItem,
};
pub use secrets::{
    describe_secret_match, is_placeholder_value, is_potentially_unsafe_pattern, mask_email,
    mask_value, scan_secrets, secret_patterns, test_custom_pattern, validate_custom_pattern,
    PreferenceKey, SecretPattern,
};
pub use share::{
    sanitize_share_request, sanitize_share_request_at, server_redaction_preferences,
    strip_control_characters, SanitizedShare,
};
#[cfg(feature = "store")]
pub use store::{
    hash_delete_token, CreatedReport, DeleteResult, ReportStore, StoreError, StoredReport,
    DATABASE_FILE, MAX_PAYLOAD_BYTES,
};
pub use types::*;
pub use validation::{
    default_settings, normalize_settings, validate_app_settings, validate_custom_pattern_schema,
    validate_delete_token, validate_report_id, validate_share_request, ShareRequest,
    ValidationIssue,
};

/// Version of the shared JSON contracts mirrored by this crate.
pub const CONTRACT_VERSION: u8 = 1;
