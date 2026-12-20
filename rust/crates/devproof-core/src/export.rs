//! Report exports, ported from `lib/export.ts`.
//!
//! Markdown, structured JSON and the standalone HTML report preserve the
//! TypeScript output byte for byte (verified by the recorded export corpus).
//! The HTML export keeps its restrictive CSP (`default-src 'none'`), performs
//! no script execution and escapes every interpolated value.

use crate::js;
use crate::redact::redact_text;
use crate::report::get_report_readiness;
use crate::secrets::scan_secrets;
use crate::types::{
    AnalysisResult, BugCategory, LogSection, LogSource, RedactionPreferences, RedactionSummary,
    ReportDraft, SanitizedSection, SecretMatch,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const ENVIRONMENT_FIELDS: [(&str, &str); 6] = [
    ("os", "Operating system"),
    ("runtime", "Runtime / language version"),
    ("browser", "Browser"),
    ("appVersion", "App version / commit"),
    ("deployment", "Deployment target"),
    ("dependencies", "Relevant dependencies"),
];

fn category_label(category: BugCategory) -> &'static str {
    match category {
        BugCategory::Runtime => "Runtime error",
        BugCategory::Build => "Build / compile",
        BugCategory::Dependency => "Dependency",
        BugCategory::Database => "Database",
        BugCategory::Network => "Network / API",
        BugCategory::Authentication => "Authentication",
        BugCategory::Configuration => "Configuration",
        BugCategory::Testing => "Tests",
        BugCategory::Performance => "Performance",
        BugCategory::Unknown => "Uncategorized",
    }
}

fn secret_category_label(category: &str) -> &str {
    match category {
        "cloud" => "Cloud credential",
        "token" => "Access token",
        "password" => "Password",
        "private_key" => "Private key",
        "email" => "Email address",
        "connection" => "Connection string",
        "generic" => "Generic secret",
        "custom" => "Custom pattern",
        other => other,
    }
}

fn environment_value<'a>(environment: &'a crate::types::EnvironmentDetails, key: &str) -> &'a str {
    match key {
        "os" => &environment.os,
        "runtime" => &environment.runtime,
        "browser" => &environment.browser,
        "appVersion" => &environment.app_version,
        "deployment" => &environment.deployment,
        "dependencies" => &environment.dependencies,
        _ => "",
    }
}

fn environment_value_mut<'a>(
    environment: &'a mut crate::types::EnvironmentDetails,
    key: &str,
) -> &'a mut String {
    match key {
        "os" => &mut environment.os,
        "runtime" => &mut environment.runtime,
        "browser" => &mut environment.browser,
        "appVersion" => &mut environment.app_version,
        "deployment" => &mut environment.deployment,
        "dependencies" => &mut environment.dependencies,
        _ => unreachable!("environment field"),
    }
}

/// Everything an export needs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportInput {
    pub report: ReportDraft,
    pub sections: Vec<SanitizedSection>,
    pub redaction_summary: RedactionSummary,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub analysis: Option<AnalysisResult>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generated_at: Option<String>,
}

/// A report whose free-text fields were re-scanned and redacted.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SanitizedReportFields {
    pub report: ReportDraft,
    pub redactions: usize,
    pub by_field: BTreeMap<String, usize>,
    pub placeholders: BTreeMap<String, usize>,
}

fn field_section(id: &str, name: &str, content: &str) -> LogSection {
    LogSection {
        id: id.to_string(),
        name: name.to_string(),
        source: LogSource::Paste,
        content: content.to_string(),
        // Internal only: never part of the scan or export output, and avoids
        // depending on wall-clock time in WASM builds.
        created_at: String::new(),
        file_name: None,
        bytes: content.len(),
    }
}

#[allow(clippy::too_many_arguments)]
fn redact_field(
    key: &str,
    value: &str,
    matches: &[SecretMatch],
    by_field: &mut BTreeMap<String, usize>,
    placeholders: &mut BTreeMap<String, usize>,
    redactions: &mut usize,
) -> String {
    let section_matches: Vec<&SecretMatch> = matches
        .iter()
        .filter(|matched| matched.section_id == key)
        .collect();
    let decisions = BTreeMap::new();
    let result = redact_text(value, section_matches, &decisions);
    if result.redactions > 0 {
        by_field.insert(key.to_string(), result.redactions);
    }
    *redactions += result.redactions;
    for (placeholder, count) in result.placeholders {
        *placeholders.entry(placeholder).or_insert(0) += count;
    }
    result.content
}

/// `sanitizeReportFields` from `lib/export.ts`.
pub fn sanitize_report_fields(
    report: &ReportDraft,
    preferences: &RedactionPreferences,
) -> SanitizedReportFields {
    let mut fields: Vec<(String, String, String)> = vec![
        (
            "title".to_string(),
            "Bug title".to_string(),
            report.title.clone(),
        ),
        (
            "summary".to_string(),
            "Summary".to_string(),
            report.summary.clone(),
        ),
        (
            "errorMessage".to_string(),
            "Error message".to_string(),
            report.error_message.clone(),
        ),
        (
            "stackTrace".to_string(),
            "Stack trace".to_string(),
            report.stack_trace.clone(),
        ),
        (
            "expectedBehavior".to_string(),
            "Expected behavior".to_string(),
            report.expected_behavior.clone(),
        ),
        (
            "actualBehavior".to_string(),
            "Actual behavior".to_string(),
            report.actual_behavior.clone(),
        ),
        (
            "notes".to_string(),
            "Additional notes".to_string(),
            report.notes.clone(),
        ),
    ];
    for (index, step) in report.reproduction_steps.iter().enumerate() {
        fields.push((
            format!("step-{index}"),
            format!("Reproduction step {}", index + 1),
            step.clone(),
        ));
    }
    for (key, label) in ENVIRONMENT_FIELDS {
        fields.push((
            format!("env-{key}"),
            label.to_string(),
            environment_value(&report.environment, key).to_string(),
        ));
    }

    let sections: Vec<LogSection> = fields
        .iter()
        .map(|(key, label, value)| field_section(key, label, value))
        .collect();
    let scan = scan_secrets(&sections, preferences);
    let mut by_field = BTreeMap::new();
    let mut placeholders = BTreeMap::new();
    let mut redactions = 0;

    let mut environment = report.environment.clone();
    for (key, _) in ENVIRONMENT_FIELDS {
        let redacted = redact_field(
            &format!("env-{key}"),
            environment_value(&environment, key),
            &scan.matches,
            &mut by_field,
            &mut placeholders,
            &mut redactions,
        );
        *environment_value_mut(&mut environment, key) = redacted;
    }

    let mut sanitized = report.clone();
    sanitized.title = redact_field(
        "title",
        &report.title,
        &scan.matches,
        &mut by_field,
        &mut placeholders,
        &mut redactions,
    );
    sanitized.summary = redact_field(
        "summary",
        &report.summary,
        &scan.matches,
        &mut by_field,
        &mut placeholders,
        &mut redactions,
    );
    sanitized.error_message = redact_field(
        "errorMessage",
        &report.error_message,
        &scan.matches,
        &mut by_field,
        &mut placeholders,
        &mut redactions,
    );
    sanitized.stack_trace = redact_field(
        "stackTrace",
        &report.stack_trace,
        &scan.matches,
        &mut by_field,
        &mut placeholders,
        &mut redactions,
    );
    sanitized.reproduction_steps = report
        .reproduction_steps
        .iter()
        .enumerate()
        .map(|(index, step)| {
            redact_field(
                &format!("step-{index}"),
                step,
                &scan.matches,
                &mut by_field,
                &mut placeholders,
                &mut redactions,
            )
        })
        .collect();
    sanitized.expected_behavior = redact_field(
        "expectedBehavior",
        &report.expected_behavior,
        &scan.matches,
        &mut by_field,
        &mut placeholders,
        &mut redactions,
    );
    sanitized.actual_behavior = redact_field(
        "actualBehavior",
        &report.actual_behavior,
        &scan.matches,
        &mut by_field,
        &mut placeholders,
        &mut redactions,
    );
    sanitized.environment = environment;
    sanitized.notes = redact_field(
        "notes",
        &report.notes,
        &scan.matches,
        &mut by_field,
        &mut placeholders,
        &mut redactions,
    );

    SanitizedReportFields {
        report: sanitized,
        redactions,
        by_field,
        placeholders,
    }
}

/// Log sections selected for a report.
pub fn included_logs<'a>(
    report: &ReportDraft,
    sections: &'a [SanitizedSection],
) -> Vec<&'a SanitizedSection> {
    if !report.include_logs {
        return Vec::new();
    }
    sections
        .iter()
        .filter(|section| {
            report.included_section_ids.contains(&section.section_id)
                && !js::trim(&section.content).is_empty()
        })
        .collect()
}

struct MissingInformation {
    label: String,
    required: bool,
}

fn missing_information(report: &ReportDraft, log_count: usize) -> Vec<MissingInformation> {
    get_report_readiness(report, log_count)
        .into_iter()
        .filter(|item| !item.complete)
        .map(|item| MissingInformation {
            label: item.label,
            required: item.required,
        })
        .collect()
}

fn redaction_lines(summary: &RedactionSummary, field_redactions: usize) -> Vec<String> {
    let mut lines = Vec::new();
    lines.push(format!(
        "{} sensitive value{} detected in logs; {} redacted and {} kept as reviewed false positives.",
        summary.detected,
        if summary.detected == 1 { "" } else { "s" },
        summary.redacted,
        summary.kept
    ));
    if field_redactions > 0 {
        lines.push(format!(
            "{field_redactions} additional sensitive value{} redacted from report fields.",
            if field_redactions == 1 { "" } else { "s" }
        ));
    }
    if !summary.by_category.is_empty() {
        lines.push(format!(
            "Categories: {}.",
            summary
                .by_category
                .iter()
                .map(|(category, count)| format!("{} ({count})", secret_category_label(category)))
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if !summary.placeholders.is_empty() {
        lines.push(format!(
            "Placeholders: {}.",
            summary
                .placeholders
                .iter()
                .map(|entry| format!("{} ×{}", entry.placeholder, entry.count))
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    lines.push(
        "Automated detection is best-effort. Review the report before sharing it.".to_string(),
    );
    lines
}

fn fence_for(content: &str) -> String {
    let mut longest = 0;
    let mut current = 0;
    for character in content.chars() {
        if character == '`' {
            current += 1;
            longest = longest.max(current);
        } else {
            current = 0;
        }
    }
    "`".repeat((longest + 1).max(3))
}

fn markdown_text(value: &str) -> String {
    value.replace('<', "&lt;").replace('>', "&gt;")
}

fn markdown_inline(value: &str) -> String {
    let escaped = markdown_text(value).replace('|', "\\|");
    let mut with_spaces = String::with_capacity(escaped.len());
    let mut characters = escaped.chars().peekable();
    while let Some(character) = characters.next() {
        if character == '\r' && characters.peek() == Some(&'\n') {
            characters.next();
            with_spaces.push(' ');
        } else if character == '\n' {
            with_spaces.push(' ');
        } else {
            with_spaces.push(character);
        }
    }
    js::trim(&with_spaces).to_string()
}

fn generated_at(input: &ExportInput) -> String {
    input.generated_at.clone().unwrap_or_else(js::now_iso8601)
}

/// `buildMarkdown` from `lib/export.ts`.
pub fn build_markdown(input: &ExportInput, preferences: &RedactionPreferences) -> String {
    let sanitized = sanitize_report_fields(&input.report, preferences);
    let report = &sanitized.report;
    let logs = included_logs(report, &input.sections);
    let generated_at = generated_at(input);
    let missing = missing_information(report, logs.len());
    let field_redactions = sanitized.redactions;

    let mut lines: Vec<String> = Vec::new();
    let title = markdown_inline(&report.title);
    lines.push(format!(
        "# {}",
        if title.is_empty() {
            "Untitled bug report"
        } else {
            &title
        }
    ));
    lines.push(String::new());
    lines.push(format!(
        "_Generated with DevProof on {} · {}_",
        js::format_date_time(&generated_at),
        category_label(report.category)
    ));
    lines.push(String::new());
    lines.push("## Summary".to_string());
    lines.push(String::new());
    let summary = markdown_text(&report.summary);
    lines.push(if summary.is_empty() {
        "_Not provided._".to_string()
    } else {
        summary
    });
    lines.push(String::new());
    lines.push("## Report details".to_string());
    lines.push(String::new());
    lines.push("| Field | Value |".to_string());
    lines.push("| --- | --- |".to_string());
    lines.push(format!(
        "| Category | {} |",
        markdown_inline(category_label(report.category))
    ));
    let source = markdown_inline(&report.source.section_names.join(", "));
    lines.push(format!(
        "| Source | {} |",
        if source.is_empty() {
            "Not provided"
        } else {
            &source
        }
    ));
    lines.push(format!(
        "| Analyzed | {} |",
        markdown_inline(&js::format_date_time(&report.source.analyzed_at))
    ));
    lines.push(format!(
        "| Detected errors | {} |",
        report.source.error_count
    ));
    lines.push(format!(
        "| Detected warnings | {} |",
        report.source.warning_count
    ));
    lines.push(String::new());
    lines.push("## Error message".to_string());
    lines.push(String::new());
    if !js::trim(&report.error_message).is_empty() {
        let fence = fence_for(&report.error_message);
        lines.push(format!("{fence}text"));
        lines.push(report.error_message.clone());
        lines.push(fence);
    } else {
        lines.push("_No error message was detected in the supplied logs._".to_string());
    }
    lines.push(String::new());
    lines.push("## Stack trace".to_string());
    lines.push(String::new());
    if !js::trim(&report.stack_trace).is_empty() {
        let fence = fence_for(&report.stack_trace);
        lines.push(format!("{fence}text"));
        lines.push(report.stack_trace.clone());
        lines.push(fence);
    } else {
        lines.push("_No recognizable stack trace was detected in the supplied logs._".to_string());
    }
    lines.push(String::new());
    lines.push("## Reproduction steps".to_string());
    lines.push(String::new());
    let steps: Vec<&String> = report
        .reproduction_steps
        .iter()
        .filter(|step| !js::trim(step).is_empty())
        .collect();
    if steps.is_empty() {
        lines.push("_Not provided._".to_string());
    } else {
        for (index, step) in steps.iter().enumerate() {
            lines.push(format!("{}. {}", index + 1, markdown_text(js::trim(step))));
        }
    }
    lines.push(String::new());
    lines.push("## Expected behavior".to_string());
    lines.push(String::new());
    let expected = markdown_text(js::trim(&report.expected_behavior));
    lines.push(if expected.is_empty() {
        "_Not provided._".to_string()
    } else {
        expected
    });
    lines.push(String::new());
    lines.push("## Actual behavior".to_string());
    lines.push(String::new());
    let actual = markdown_text(js::trim(&report.actual_behavior));
    lines.push(if actual.is_empty() {
        "_Not provided._".to_string()
    } else {
        actual
    });
    lines.push(String::new());
    lines.push("## Environment".to_string());
    lines.push(String::new());
    lines.push("| Field | Value |".to_string());
    lines.push("| --- | --- |".to_string());
    for (key, label) in ENVIRONMENT_FIELDS {
        let value = markdown_inline(environment_value(&report.environment, key));
        lines.push(format!(
            "| {label} | {} |",
            if value.is_empty() {
                "_Not provided._"
            } else {
                &value
            }
        ));
    }
    lines.push(String::new());
    lines.push("## Relevant logs (redacted)".to_string());
    lines.push(String::new());
    if !report.include_logs {
        lines.push("_Logs were excluded from this report by the author._".to_string());
    } else if logs.is_empty() {
        lines.push("_No log sections were selected for this report._".to_string());
    } else {
        for log in &logs {
            lines.push(format!("### {}", markdown_inline(&log.name)));
            lines.push(String::new());
            lines.push(format!(
                "_{} redaction{} in this section._",
                log.redactions,
                if log.redactions == 1 { "" } else { "s" }
            ));
            lines.push(String::new());
            let fence = fence_for(&log.content);
            lines.push(format!("{fence}text"));
            lines.push(log.content.clone());
            lines.push(fence);
            lines.push(String::new());
        }
    }
    lines.push("## Redaction summary".to_string());
    lines.push(String::new());
    for line in redaction_lines(&input.redaction_summary, field_redactions) {
        lines.push(format!("- {line}"));
    }
    lines.push(String::new());
    lines.push("## Additional notes".to_string());
    lines.push(String::new());
    let notes = markdown_text(js::trim(&report.notes));
    lines.push(if notes.is_empty() {
        "_Not provided._".to_string()
    } else {
        notes
    });
    lines.push(String::new());
    if !missing.is_empty() {
        lines.push("## Missing information".to_string());
        lines.push(String::new());
        for item in &missing {
            lines.push(format!(
                "- {}{}",
                item.label,
                if item.required {
                    " (required)"
                } else {
                    " (optional)"
                }
            ));
        }
        lines.push(String::new());
    }
    lines.push("---".to_string());
    lines.push(String::new());
    lines.push(
        "_Prepared with DevProof. Detection is not perfect; review redactions before sharing._"
            .to_string(),
    );
    lines.push(String::new());

    lines.join("\n")
}

/// `buildJson` from `lib/export.ts`.
pub fn build_json(input: &ExportInput, preferences: &RedactionPreferences) -> String {
    let sanitized = sanitize_report_fields(&input.report, preferences);
    let report = &sanitized.report;
    let logs = included_logs(report, &input.sections);
    let missing = missing_information(report, logs.len());
    let generated_at = generated_at(input);

    let payload = serde_json::json!({
        "schema": "devproof.report.v1",
        "generator": "DevProof",
        "exportedAt": generated_at,
        "report": {
            "title": report.title,
            "summary": report.summary,
            "category": serde_json::to_value(report.category).expect("category serializes"),
            "categoryLabel": category_label(report.category),
            "errorMessage": report.error_message,
            "stackTrace": report.stack_trace,
            "reproductionSteps": report.reproduction_steps.iter().filter(|step| !js::trim(step).is_empty()).collect::<Vec<_>>(),
            "expectedBehavior": report.expected_behavior,
            "actualBehavior": report.actual_behavior,
            "environment": report.environment,
            "notes": report.notes,
            "source": report.source,
            "createdAt": report.created_at,
            "updatedAt": report.updated_at,
        },
        "logs": if report.include_logs {
            serde_json::Value::Array(logs.iter().map(|log| serde_json::json!({
                "name": log.name,
                "content": log.content,
                "redactions": log.redactions,
            })).collect())
        } else {
            serde_json::Value::Array(Vec::new())
        },
        "logsIncluded": report.include_logs,
        "redaction": {
            "logs": input.redaction_summary,
            "reportFields": sanitized.redactions,
            "note": "Automated detection is best-effort. Review before sharing.",
        },
        "analysis": input.analysis.as_ref().map(|analysis| serde_json::json!({
            "analyzedAt": analysis.analyzed_at,
            "totalLines": analysis.total_lines,
            "errorCount": analysis.errors.len(),
            "warningCount": analysis.warnings.len(),
            "frameCount": analysis.frames.len(),
            "repeatedErrorCount": analysis.repeated.len(),
            "truncated": analysis.truncated,
        })),
        "missingInformation": missing.iter().map(|item| serde_json::json!({
            "label": item.label,
            "required": item.required,
        })).collect::<Vec<_>>(),
    });

    serde_json::to_string_pretty(&payload).expect("payload serializes")
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn html_value(value: &str, fallback: &str) -> String {
    if js::trim(value).is_empty() {
        format!("<span class=\"missing\">{}</span>", escape_html(fallback))
    } else {
        escape_html(value)
    }
}

fn html_pre(value: &str, fallback: &str) -> String {
    if js::trim(value).is_empty() {
        format!("<p class=\"missing\">{}</p>", escape_html(fallback))
    } else {
        format!("<pre>{}</pre>", escape_html(value))
    }
}

fn html_list(items: &[String]) -> String {
    format!(
        "<ol>{}</ol>",
        items
            .iter()
            .map(|item| format!("<li>{}</li>", escape_html(item)))
            .collect::<Vec<_>>()
            .join("")
    )
}

/// Substitute `{{TOKEN}}` placeholders in one pass, so substituted values are
/// never re-scanned for placeholders.
fn render(template: &str, values: &[(&str, String)]) -> String {
    let mut output = String::with_capacity(template.len());
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        output.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        if let Some(end) = after.find("}}") {
            let key = &after[..end];
            if let Some((_, value)) = values.iter().find(|(name, _)| *name == key) {
                output.push_str(value);
                rest = &after[end + 2..];
                continue;
            }
        }
        output.push_str("{{");
        rest = after;
    }
    output.push_str(rest);
    output
}

const HTML_TEMPLATE: &str = r#"<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<meta name="generator" content="DevProof" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;" />
<title>{{DOC_TITLE}} · DevProof</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f6f7; --sheet:#ffffff; --ink:#18181b; --muted:#66666f; --border:#e4e4e7; --soft:#f5f5f6; --accent:#2458e6; --warn:#9a5b08; --warn-bg:#fdf6e7; }
  * { box-sizing: border-box; }
  body { margin:0; padding:40px 20px; background:var(--bg); color:var(--ink); font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; font-size:15px; line-height:1.65; -webkit-font-smoothing:antialiased; }
  .sheet { max-width: 880px; margin: 0 auto; background:var(--sheet); border:1px solid var(--border); border-radius:14px; box-shadow: 0 24px 64px -32px rgb(16 16 20 / .25), 0 2px 6px rgb(16 16 20 / .04); overflow:hidden; }
  .head { padding:36px 40px 28px; border-bottom:1px solid var(--border); background:linear-gradient(180deg, rgb(36 88 230 / .035), transparent 80%); }
  .brand { display:flex; align-items:center; gap:10px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:var(--muted); }
  .mark { width:22px; height:22px; border:1px solid var(--border); border-radius:6px; display:grid; place-items:center; color:var(--accent); font-size:12px; }
  h1 { margin:18px 0 12px; font-size:clamp(26px, 4vw, 36px); line-height:1.2; letter-spacing:-.03em; font-weight:650; }
  .meta { display:flex; flex-wrap:wrap; gap:8px; margin-top:14px; }
  .badge { display:inline-flex; align-items:center; border:1px solid var(--border); background:var(--soft); border-radius:999px; padding:3px 9px; font-size:11px; color:var(--muted); }
  .body { padding:8px 40px 40px; }
  section { padding-top:30px; }
  h2 { margin:0 0 14px; padding-bottom:9px; border-bottom:1px solid var(--border); font-size:11px; line-height:1; letter-spacing:.1em; text-transform:uppercase; color:var(--muted); font-weight:600; }
  h3 { margin:0; font-size:14px; letter-spacing:-.01em; }
  p { margin:0 0 12px; }
  .text { white-space:pre-wrap; overflow-wrap:anywhere; }
  .muted { color:var(--muted); }
  .missing { color:var(--warn); font-style:italic; }
  pre { margin:0; padding:14px 16px; overflow:auto; background:var(--soft); border:1px solid var(--border); border-radius:8px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:12px; line-height:1.65; white-space:pre-wrap; overflow-wrap:anywhere; }
  ol, ul { margin:0; padding-left:22px; }
  li { margin:5px 0; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { padding:9px 10px; border-bottom:1px solid var(--border); text-align:left; vertical-align:top; }
  th[scope="row"] { width:34%; color:var(--muted); font-weight:500; }
  .log-block { margin-bottom:18px; }
  .log-head { display:flex; align-items:baseline; justify-content:space-between; gap:12px; margin-bottom:8px; }
  .log-head span { color:var(--muted); font-size:11px; }
  .redactions { margin-top:12px; }
  .redactions code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size:11px; background:var(--soft); border:1px solid var(--border); border-radius:4px; padding:1px 4px; }
  .note { padding:14px 16px; background:var(--warn-bg); border:1px solid rgb(154 91 8 / .2); border-radius:8px; color:var(--muted); font-size:13px; }
  .missing-list li span { color:var(--muted); font-size:11px; text-transform:uppercase; letter-spacing:.06em; margin-left:4px; }
  .foot { padding:20px 40px 30px; border-top:1px solid var(--border); color:var(--muted); font-size:12px; display:flex; justify-content:space-between; gap:16px; flex-wrap:wrap; }
  .foot strong { color:var(--ink); font-weight:600; }
  @media (max-width: 640px) { body{padding:0} .sheet{border-radius:0;border-left:0;border-right:0} .head,.body,.foot{padding-left:20px;padding-right:20px} }
  @media (prefers-color-scheme: dark) { :root { --bg:#08090a; --sheet:#0e0f11; --ink:#f3f3f4; --muted:#a0a0aa; --border:#232428; --soft:#141518; --accent:#7b9cff; --warn:#e9b458; --warn-bg:#1a1710; } .head{background:linear-gradient(180deg, rgb(123 156 255 / .05), transparent 80%)} }
  @media print { body{background:#fff;padding:0} .sheet{box-shadow:none;border:0;border-radius:0} .head{background:none} pre{white-space:pre-wrap} }
</style>
</head>
<body>
<main class="sheet">
  <header class="head">
    <div class="brand"><span class="mark">✓</span> DevProof · Bug report</div>
    <h1>{{REPORT_TITLE}}</h1>
    <div class="meta">
      {{META_BADGES}}
      <span class="badge">Generated {{GENERATED_AT}}</span>
    </div>
  </header>
  <div class="body">
    <section>
      <h2>Summary</h2>
      <div class="text">{{SUMMARY}}</div>
    </section>
    <section>
      <h2>Error message</h2>
      {{ERROR_MESSAGE}}
    </section>
    <section>
      <h2>Stack trace</h2>
      {{STACK_TRACE}}
    </section>
    <section>
      <h2>Reproduction steps</h2>
      {{STEPS}}
    </section>
    <section>
      <h2>Expected behavior</h2>
      <div class="text">{{EXPECTED}}</div>
    </section>
    <section>
      <h2>Actual behavior</h2>
      <div class="text">{{ACTUAL}}</div>
    </section>
    <section>
      <h2>Environment</h2>
      <table><tbody>{{ENVIRONMENT_ROWS}}</tbody></table>
    </section>
    <section>
      <h2>Relevant logs (redacted)</h2>
      {{LOG_SECTIONS}}
    </section>
    <section>
      <h2>Redaction summary</h2>
      <p class="muted">{{REDACTION_TEXT}}</p>
      {{PLACEHOLDER_ROWS}}
      <p class="note" style="margin-top:14px">Automated detection is best-effort. Review this report before sharing it.</p>
    </section>
    <section>
      <h2>Additional notes</h2>
      <div class="text">{{NOTES}}</div>
    </section>
    {{MISSING_SECTION}}
  </div>
  <footer class="foot">
    <span>Prepared with <strong>DevProof</strong> · local-first bug reports</span>
    <span>{{FOOTER_SECTIONS}}</span>
  </footer>
</main>
</body>
</html>"#;

/// `buildStandaloneHtml` from `lib/export.ts`.
pub fn build_standalone_html(input: &ExportInput, preferences: &RedactionPreferences) -> String {
    let sanitized = sanitize_report_fields(&input.report, preferences);
    let report = &sanitized.report;
    let logs = included_logs(report, &input.sections);
    let generated_at = generated_at(input);
    let missing = missing_information(report, logs.len());
    let steps: Vec<String> = report
        .reproduction_steps
        .iter()
        .filter(|step| !js::trim(step).is_empty())
        .cloned()
        .collect();

    let meta_badges = [
        category_label(report.category).to_string(),
        format!(
            "{} error{}",
            report.source.error_count,
            if report.source.error_count == 1 {
                ""
            } else {
                "s"
            }
        ),
        format!(
            "{} warning{}",
            report.source.warning_count,
            if report.source.warning_count == 1 {
                ""
            } else {
                "s"
            }
        ),
        format!(
            "{} log section{}",
            logs.len(),
            if logs.len() == 1 { "" } else { "s" }
        ),
    ]
    .iter()
    .map(|badge| format!("<span class=\"badge\">{}</span>", escape_html(badge)))
    .collect::<Vec<_>>()
    .join("");

    let environment_rows = ENVIRONMENT_FIELDS
        .iter()
        .map(|(key, label)| {
            format!(
                "<tr><th scope=\"row\">{}</th><td>{}</td></tr>",
                escape_html(label),
                html_value(environment_value(&report.environment, key), "Not provided")
            )
        })
        .collect::<Vec<_>>()
        .join("");

    let log_sections = if !report.include_logs {
        "<p class=\"missing\">Logs were excluded from this report by the author.</p>".to_string()
    } else if logs.is_empty() {
        "<p class=\"missing\">No log sections were selected for this report.</p>".to_string()
    } else {
        logs.iter()
            .map(|log| {
                format!(
                    "\n        <div class=\"log-block\">\n          <div class=\"log-head\">\n            <h3>{}</h3>\n            <span>{} redaction{}</span>\n          </div>\n          <pre>{}</pre>\n        </div>",
                    escape_html(&log.name),
                    log.redactions,
                    if log.redactions == 1 { "" } else { "s" },
                    escape_html(&log.content)
                )
            })
            .collect::<Vec<_>>()
            .join("")
    };

    let placeholder_rows = if input.redaction_summary.placeholders.is_empty() {
        String::new()
    } else {
        format!(
            "<table class=\"redactions\"><thead><tr><th scope=\"col\">Placeholder</th><th scope=\"col\">Count</th></tr></thead><tbody>{}</tbody></table>",
            input
                .redaction_summary
                .placeholders
                .iter()
                .map(|entry| format!(
                    "<tr><td><code>{}</code></td><td>{}</td></tr>",
                    escape_html(&entry.placeholder),
                    entry.count
                ))
                .collect::<Vec<_>>()
                .join("")
        )
    };

    let missing_section = if missing.is_empty() {
        String::new()
    } else {
        format!(
            "<section><h2>Missing information</h2><ul class=\"missing-list\">{}</ul></section>",
            missing
                .iter()
                .map(|item| format!(
                    "<li>{} <span>{}</span></li>",
                    escape_html(&item.label),
                    if item.required {
                        "required"
                    } else {
                        "optional"
                    }
                ))
                .collect::<Vec<_>>()
                .join("")
        )
    };

    let redaction_text = [
        format!(
            "{} sensitive value{} detected in logs; {} redacted and {} kept as reviewed false positives.",
            input.redaction_summary.detected,
            if input.redaction_summary.detected == 1 { "" } else { "s" },
            input.redaction_summary.redacted,
            input.redaction_summary.kept
        ),
        if sanitized.redactions > 0 {
            format!(
                "{} additional sensitive value{} redacted from report fields.",
                sanitized.redactions,
                if sanitized.redactions == 1 { "" } else { "s" }
            )
        } else {
            String::new()
        },
    ]
    .into_iter()
    .filter(|part| !part.is_empty())
    .collect::<Vec<_>>()
    .join(" ");

    let footer_sections = if report.source.section_names.is_empty() {
        "No source sections".to_string()
    } else {
        report.source.section_names.join(" · ")
    };
    let values: Vec<(&str, String)> = vec![
        (
            "DOC_TITLE",
            escape_html(if report.title.is_empty() {
                "Bug report"
            } else {
                &report.title
            }),
        ),
        (
            "REPORT_TITLE",
            escape_html(if report.title.is_empty() {
                "Untitled bug report"
            } else {
                &report.title
            }),
        ),
        ("META_BADGES", meta_badges),
        (
            "GENERATED_AT",
            escape_html(&js::format_date_time(&generated_at)),
        ),
        ("SUMMARY", html_value(&report.summary, "Not provided.")),
        (
            "ERROR_MESSAGE",
            html_pre(
                &report.error_message,
                "No error message was detected in the supplied logs.",
            ),
        ),
        (
            "STACK_TRACE",
            html_pre(
                &report.stack_trace,
                "No recognizable stack trace was detected in the supplied logs.",
            ),
        ),
        (
            "STEPS",
            if steps.is_empty() {
                "<p class=\"missing\">Not provided.</p>".to_string()
            } else {
                html_list(&steps)
            },
        ),
        (
            "EXPECTED",
            html_value(&report.expected_behavior, "Not provided."),
        ),
        (
            "ACTUAL",
            html_value(&report.actual_behavior, "Not provided."),
        ),
        ("ENVIRONMENT_ROWS", environment_rows),
        ("LOG_SECTIONS", log_sections),
        ("REDACTION_TEXT", escape_html(&redaction_text)),
        ("PLACEHOLDER_ROWS", placeholder_rows),
        ("NOTES", html_value(&report.notes, "Not provided.")),
        ("MISSING_SECTION", missing_section),
        ("FOOTER_SECTIONS", escape_html(&footer_sections)),
    ];

    render(HTML_TEMPLATE, &values)
}

/// Supported export formats.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    Markdown,
    Json,
    Html,
}

/// One rendered export.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFile {
    pub filename: String,
    pub content: String,
    pub mime_type: String,
}

/// Format metadata from `EXPORT_FORMATS`.
pub fn export_formats() -> [(
    ExportFormat,
    &'static str,
    &'static str,
    &'static str,
    &'static str,
); 3] {
    [
        (
            ExportFormat::Markdown,
            "Markdown",
            "md",
            "text/markdown",
            "Paste into GitHub, Jira, Linear, or a PR description.",
        ),
        (
            ExportFormat::Json,
            "JSON",
            "json",
            "application/json",
            "Structured data for your own tooling or archives.",
        ),
        (
            ExportFormat::Html,
            "Standalone HTML",
            "html",
            "text/html",
            "A self-contained, readable report that needs no DevProof.",
        ),
    ]
}

/// `buildExport` from `lib/export.ts`.
pub fn build_export(
    format: ExportFormat,
    input: &ExportInput,
    preferences: &RedactionPreferences,
) -> ExportFile {
    let (content, extension, mime_type) = match format {
        ExportFormat::Markdown => (build_markdown(input, preferences), "md", "text/markdown"),
        ExportFormat::Json => (build_json(input, preferences), "json", "application/json"),
        ExportFormat::Html => (
            build_standalone_html(input, preferences),
            "html",
            "text/html",
        ),
    };
    ExportFile {
        filename: format!(
            "{}.{}",
            js::slugify(&input.report.title, "devproof-report"),
            extension
        ),
        content,
        mime_type: mime_type.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report() -> ReportDraft {
        ReportDraft {
            version: 1,
            title: "Test Report".to_string(),
            summary: "A test summary".to_string(),
            category: BugCategory::Runtime,
            error_message: "TypeError: something failed".to_string(),
            stack_trace: "at foo (bar.ts:10:5)".to_string(),
            reproduction_steps: vec!["Step 1".to_string(), "Step 2".to_string()],
            expected_behavior: "It should work".to_string(),
            actual_behavior: "It failed".to_string(),
            environment: crate::types::EnvironmentDetails {
                os: "Linux".to_string(),
                runtime: "Node 22".to_string(),
                browser: String::new(),
                app_version: String::new(),
                deployment: String::new(),
                dependencies: String::new(),
            },
            notes: "Test notes".to_string(),
            include_logs: true,
            included_section_ids: vec!["sec-1".to_string()],
            created_at: "2026-11-24T09:42:30.000Z".to_string(),
            updated_at: "2026-11-24T09:42:30.000Z".to_string(),
            source: crate::types::ReportSource {
                section_names: vec!["app.log".to_string()],
                analyzed_at: "2026-11-24T09:42:30.000Z".to_string(),
                error_count: 1,
                warning_count: 0,
            },
        }
    }

    fn input() -> ExportInput {
        ExportInput {
            report: report(),
            sections: vec![SanitizedSection {
                section_id: "sec-1".to_string(),
                name: "app.log".to_string(),
                content: "Error at line 10".to_string(),
                redactions: 1,
            }],
            redaction_summary: RedactionSummary {
                detected: 1,
                redacted: 1,
                kept: 0,
                by_category: [("token".to_string(), 1)].into_iter().collect(),
                placeholders: vec![crate::types::PlaceholderCount {
                    placeholder: "[REDACTED:JWT]".to_string(),
                    count: 1,
                }],
                report_fields: None,
            },
            analysis: None,
            generated_at: Some("2026-01-01T00:00:00.000Z".to_string()),
        }
    }

    fn preferences() -> RedactionPreferences {
        crate::validation::default_settings().redaction
    }

    #[test]
    fn builds_all_formats_with_expected_filenames() {
        for (format, extension) in [
            (ExportFormat::Markdown, "md"),
            (ExportFormat::Json, "json"),
            (ExportFormat::Html, "html"),
        ] {
            let output = build_export(format, &input(), &preferences());
            assert_eq!(output.filename, format!("test-report.{extension}"));
            assert!(!output.content.is_empty());
        }
    }

    #[test]
    fn html_export_escapes_and_keeps_the_csp() {
        let mut input = input();
        input.report.title = "<script>alert(1)</script>".to_string();
        input.report.notes = "</pre><script>alert(2)</script>".to_string();
        let html = build_standalone_html(&input, &preferences());
        assert!(html.contains("Content-Security-Policy"));
        assert!(html.contains("default-src 'none'"));
        assert!(!html.contains("<script"));
        assert!(!html.contains("javascript:"));
        assert!(html.contains("&lt;script&gt;"));
    }

    #[test]
    fn handles_empty_titles() {
        let mut input = input();
        input.report.title = String::new();
        let markdown = build_markdown(&input, &preferences());
        assert!(markdown.contains("# Untitled bug report"));
    }
}
