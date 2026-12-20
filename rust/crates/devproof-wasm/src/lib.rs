//! Browser WASM bindings for the DevProof Rust core.
//!
//! All structured values cross the boundary as JSON strings, matching the
//! napi adapter and keeping the JS glue minimal. These functions never read
//! the wall clock: callers pass timestamps, which keeps WASM deterministic and
//! avoids `SystemTime` (unsupported on `wasm32-unknown-unknown`).
//!
//! Nothing is uploaded. The WASM module runs entirely in the browser, so the
//! local-first privacy model is unchanged.

use devproof_core::{
    analyze_logs_at, build_export, create_report_draft_at, normalize_settings, redact_sections,
    redact_text, sanitize_share_request_at, scan_secrets, summarize_analysis, test_custom_pattern,
    validate_custom_pattern, validate_share_request, AnalysisResult, ExportFormat, ExportInput,
    LogSection, RedactionDecision, RedactionPreferences, RedactionSummary, SecretMatch,
    ShareRequest,
};
use serde::de::DeserializeOwned;
use serde::Serialize;
use std::collections::BTreeMap;
use wasm_bindgen::prelude::*;

fn js_error(error: impl ToString) -> JsValue {
    JsValue::from_str(&error.to_string())
}

fn parse<T: DeserializeOwned>(input: &str) -> Result<T, JsValue> {
    serde_json::from_str(input).map_err(js_error)
}

fn encode<T: Serialize>(value: &T) -> Result<String, JsValue> {
    serde_json::to_string(value).map_err(js_error)
}

/// Version of the contract mirrored by this build.
#[wasm_bindgen(js_name = "contractVersion")]
pub fn contract_version() -> u32 {
    u32::from(devproof_core::CONTRACT_VERSION)
}

/// Analyze log sections at a caller-supplied timestamp.
#[wasm_bindgen(js_name = "analyzeLogs")]
pub fn analyze_logs(sections_json: &str, analyzed_at: &str) -> Result<String, JsValue> {
    let sections: Vec<LogSection> = parse(sections_json)?;
    encode(&analyze_logs_at(&sections, analyzed_at))
}

/// Scan log sections for secrets.
#[wasm_bindgen(js_name = "scanSecrets")]
pub fn scan_secrets_js(sections_json: &str, preferences_json: &str) -> Result<String, JsValue> {
    let sections: Vec<LogSection> = parse(sections_json)?;
    let preferences: RedactionPreferences = parse(preferences_json)?;
    encode(&scan_secrets(&sections, &preferences))
}

/// Redact log sections.
#[wasm_bindgen(js_name = "redactSections")]
pub fn redact_sections_js(
    sections_json: &str,
    matches_json: &str,
    decisions_json: &str,
) -> Result<String, JsValue> {
    let sections: Vec<LogSection> = parse(sections_json)?;
    let matches: Vec<SecretMatch> = parse(matches_json)?;
    let decisions: BTreeMap<String, RedactionDecision> = parse(decisions_json)?;
    encode(&redact_sections(&sections, &matches, &decisions))
}

/// Redact one string.
#[wasm_bindgen(js_name = "redactText")]
pub fn redact_text_js(
    text: &str,
    matches_json: &str,
    decisions_json: &str,
) -> Result<String, JsValue> {
    let matches: Vec<SecretMatch> = parse(matches_json)?;
    let decisions: BTreeMap<String, RedactionDecision> = parse(decisions_json)?;
    encode(&redact_text(text, matches.iter(), &decisions))
}

/// Create a report draft at a caller-supplied timestamp.
#[wasm_bindgen(js_name = "createReportDraft")]
pub fn create_report_draft(
    analysis_json: &str,
    sections_json: &str,
    redaction_json: &str,
    now: &str,
) -> Result<String, JsValue> {
    let analysis: AnalysisResult = parse(analysis_json)?;
    let sections: Vec<LogSection> = parse(sections_json)?;
    let redaction: Option<RedactionSummary> = parse(redaction_json)?;
    encode(&create_report_draft_at(
        &analysis,
        &sections,
        redaction.as_ref(),
        now,
    ))
}

/// Build an export. `generated_at` overrides the input's optional timestamp.
#[wasm_bindgen(js_name = "buildExport")]
pub fn build_export_js(
    format: &str,
    input_json: &str,
    preferences_json: &str,
    generated_at: &str,
) -> Result<String, JsValue> {
    let format = match format {
        "markdown" => ExportFormat::Markdown,
        "json" => ExportFormat::Json,
        "html" => ExportFormat::Html,
        other => return Err(js_error(format!("unsupported export format {other:?}"))),
    };
    let mut input: ExportInput = parse(input_json)?;
    if !generated_at.is_empty() {
        input.generated_at = Some(generated_at.to_string());
    }
    let preferences: RedactionPreferences = parse(preferences_json)?;
    encode(&build_export(format, &input, &preferences))
}

/// Validate a share request, returning `{ ok, data }` or `{ ok, issues }`.
#[wasm_bindgen(js_name = "validateShareRequest")]
pub fn validate_share_request_js(input_json: &str) -> Result<String, JsValue> {
    let value: serde_json::Value = parse(input_json)?;
    let outcome = match validate_share_request(&value) {
        Ok(request) => serde_json::json!({ "ok": true, "data": request }),
        Err(issues) => serde_json::json!({ "ok": false, "issues": issues }),
    };
    encode(&outcome)
}

/// Sanitize a share request at a caller-supplied timestamp.
#[wasm_bindgen(js_name = "sanitizeShareRequest")]
pub fn sanitize_share_request_js(request_json: &str, shared_at: &str) -> Result<String, JsValue> {
    let request: ShareRequest = parse(request_json)?;
    let result = sanitize_share_request_at(&request, shared_at);
    encode(&serde_json::json!({
        "payload": result.payload,
        "serverRedactions": result.server_redactions,
    }))
}

/// Normalize persisted settings.
#[wasm_bindgen(js_name = "normalizeSettings")]
pub fn normalize_settings_js(input_json: &str) -> Result<String, JsValue> {
    let value: serde_json::Value = parse(input_json)?;
    encode(&normalize_settings(&value))
}

/// Validate a custom pattern.
#[wasm_bindgen(js_name = "validateCustomPattern")]
pub fn validate_custom_pattern_js(pattern: &str, flags: &str) -> Result<String, JsValue> {
    let outcome = match validate_custom_pattern(pattern, flags) {
        Ok(flags) => serde_json::json!({ "ok": true, "flags": flags }),
        Err(error) => serde_json::json!({ "ok": false, "error": error }),
    };
    encode(&outcome)
}

/// Test a custom pattern against a sample.
#[wasm_bindgen(js_name = "testCustomPattern")]
pub fn test_custom_pattern_js(pattern: &str, flags: &str, sample: &str) -> Result<String, JsValue> {
    let result = test_custom_pattern(pattern, flags, sample);
    encode(&serde_json::json!({
        "ok": result.ok,
        "error": result.error,
        "matches": result.matches,
    }))
}

/// Summarize an analysis result.
#[wasm_bindgen(js_name = "summarizeAnalysis")]
pub fn summarize_analysis_js(analysis_json: &str) -> Result<String, JsValue> {
    let analysis: AnalysisResult = parse(analysis_json)?;
    Ok(summarize_analysis(&analysis))
}
