//! Validation, ported from `lib/validation.ts` (Zod 4 schemas).
//!
//! The Rust port validates `serde_json::Value` directly and reproduces Zod's
//! issue paths, messages and ordering. Unknown object keys are stripped, as
//! Zod's default object mode does. The recorded corpus in
//! `rust/fixtures/validation-corpus.json` is the behavioural reference.

use crate::js;
use crate::types::{
    AppSettings, BugCategory, CustomPattern, EnvironmentDetails, FilePreferences,
    RedactionPreferences, RedactionSummary, ReportDraft, ReportSource, SharedLog, ThemePreference,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// One validation failure, mirroring a Zod issue's path and message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ValidationIssue {
    pub path: Vec<String>,
    pub message: String,
}

impl ValidationIssue {
    /// Create an issue at a path.
    pub fn new(path: Vec<String>, message: impl Into<String>) -> Self {
        Self {
            path,
            message: message.into(),
        }
    }
}

fn child(path: &[String], key: &str) -> Vec<String> {
    let mut next = path.to_vec();
    next.push(key.to_string());
    next
}

fn child_index(path: &[String], index: usize) -> Vec<String> {
    child(path, &index.to_string())
}

fn zod_type(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::Number(_) => "number",
        Value::String(_) => "string",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    }
}

fn received(value: Option<&Value>) -> String {
    match value {
        Some(value) => zod_type(value).to_string(),
        None => "undefined".to_string(),
    }
}

fn validate_object<'v>(
    value: Option<&'v Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<&'v Map<String, Value>> {
    match value {
        Some(Value::Object(object)) => Some(object),
        other => {
            issues.push(ValidationIssue::new(
                path.to_vec(),
                format!(
                    "Invalid input: expected object, received {}",
                    received(other)
                ),
            ));
            None
        }
    }
}

fn validate_array<'v>(
    value: Option<&'v Value>,
    path: &[String],
    max: usize,
    issues: &mut Vec<ValidationIssue>,
) -> Option<&'v Vec<Value>> {
    match value {
        Some(Value::Array(items)) => {
            if items.len() > max {
                issues.push(ValidationIssue::new(
                    path.to_vec(),
                    format!("Too big: expected array to have <={max} items"),
                ));
                return None;
            }
            Some(items)
        }
        other => {
            issues.push(ValidationIssue::new(
                path.to_vec(),
                format!(
                    "Invalid input: expected array, received {}",
                    received(other)
                ),
            ));
            None
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn validate_string(
    value: Option<&Value>,
    path: &[String],
    trim: bool,
    min: Option<usize>,
    min_message: Option<&str>,
    max: Option<usize>,
    issues: &mut Vec<ValidationIssue>,
) -> Option<String> {
    let Some(value) = value else {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            "Invalid input: expected string, received undefined",
        ));
        return None;
    };
    let Value::String(raw) = value else {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            format!(
                "Invalid input: expected string, received {}",
                zod_type(value)
            ),
        ));
        return None;
    };
    let text = if trim { js::trim(raw) } else { raw.as_str() };
    let length = js::utf16_len(text);
    if let Some(minimum) = min {
        if length < minimum {
            issues.push(ValidationIssue::new(
                path.to_vec(),
                min_message.map(str::to_string).unwrap_or_else(|| {
                    format!("Too small: expected string to have >={minimum} characters")
                }),
            ));
        }
    }
    if let Some(maximum) = max {
        if length > maximum {
            issues.push(ValidationIssue::new(
                path.to_vec(),
                format!("Too big: expected string to have <={maximum} characters"),
            ));
        }
    }
    Some(text.to_string())
}

fn format_limit(value: f64) -> String {
    if value.fract() == 0.0 {
        format!("{}", value as i64)
    } else {
        value.to_string()
    }
}

fn validate_number(
    value: Option<&Value>,
    path: &[String],
    min: Option<f64>,
    max: Option<f64>,
    integer: bool,
    issues: &mut Vec<ValidationIssue>,
) -> Option<f64> {
    let Some(value) = value else {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            "Invalid input: expected number, received undefined",
        ));
        return None;
    };
    let Value::Number(number) = value else {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            format!(
                "Invalid input: expected number, received {}",
                zod_type(value)
            ),
        ));
        return None;
    };
    let number = number.as_f64().expect("JSON numbers are finite");
    if integer && number.fract() != 0.0 {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            "Invalid input: expected int, received number",
        ));
        return None;
    }
    if let Some(minimum) = min {
        if number < minimum {
            issues.push(ValidationIssue::new(
                path.to_vec(),
                format!(
                    "Too small: expected number to be >={}",
                    format_limit(minimum)
                ),
            ));
        }
    }
    if let Some(maximum) = max {
        if number > maximum {
            issues.push(ValidationIssue::new(
                path.to_vec(),
                format!("Too big: expected number to be <={}", format_limit(maximum)),
            ));
        }
    }
    Some(number)
}

fn validate_boolean(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<bool> {
    match value {
        Some(Value::Bool(value)) => Some(*value),
        other => {
            issues.push(ValidationIssue::new(
                path.to_vec(),
                format!(
                    "Invalid input: expected boolean, received {}",
                    received(other)
                ),
            ));
            None
        }
    }
}

fn validate_enum(
    value: Option<&Value>,
    path: &[String],
    options: &[&str],
    issues: &mut Vec<ValidationIssue>,
) -> Option<String> {
    let Some(value) = value else {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            "Invalid input: expected string, received undefined",
        ));
        return None;
    };
    let Value::String(text) = value else {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            format!(
                "Invalid input: expected string, received {}",
                zod_type(value)
            ),
        ));
        return None;
    };
    if options.contains(&text.as_str()) {
        Some(text.clone())
    } else {
        issues.push(ValidationIssue::new(
            path.to_vec(),
            format!(
                "Invalid option: expected one of {}",
                options
                    .iter()
                    .map(|option| format!("\"{option}\""))
                    .collect::<Vec<_>>()
                    .join("|")
            ),
        ));
        None
    }
}

fn validate_literal_one(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<u8> {
    if let Some(Value::Number(number)) = value {
        if number.as_f64() == Some(1.0) {
            return Some(1);
        }
    }
    issues.push(ValidationIssue::new(
        path.to_vec(),
        "Invalid input: expected 1",
    ));
    None
}

fn parse_enum<T: serde::de::DeserializeOwned>(key: &str) -> T {
    serde_json::from_value(Value::String(key.to_string())).expect("validated enum value")
}

fn parse_custom_pattern(
    value: &Value,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<CustomPattern> {
    let object = validate_object(Some(value), path, issues)?;
    let id = validate_string(
        object.get("id"),
        &child(path, "id"),
        false,
        Some(1),
        None,
        Some(80),
        issues,
    );
    let name = validate_string(
        object.get("name"),
        &child(path, "name"),
        true,
        Some(1),
        Some("Give the pattern a name."),
        Some(60),
        issues,
    );
    let pattern = validate_string(
        object.get("pattern"),
        &child(path, "pattern"),
        true,
        Some(1),
        Some("Pattern cannot be empty."),
        Some(300),
        issues,
    );
    let flags = validate_string(
        object.get("flags"),
        &child(path, "flags"),
        false,
        None,
        None,
        Some(6),
        issues,
    )
    .filter(|flags| {
        if flags.chars().all(|flag| "gimsuy".contains(flag)) {
            true
        } else {
            issues.push(ValidationIssue::new(
                child(path, "flags"),
                "Flags may only contain g, i, m, s, u, or y.",
            ));
            false
        }
    });
    let enabled = validate_boolean(object.get("enabled"), &child(path, "enabled"), issues);
    let created_at = validate_string(
        object.get("createdAt"),
        &child(path, "createdAt"),
        false,
        Some(1),
        None,
        Some(64),
        issues,
    );
    Some(CustomPattern {
        id: id?,
        name: name?,
        pattern: pattern?,
        flags: flags?,
        enabled: enabled?,
        created_at: created_at?,
    })
}

fn parse_environment(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<EnvironmentDetails> {
    let object = validate_object(value, path, issues)?;
    let os = validate_string(
        object.get("os"),
        &child(path, "os"),
        false,
        None,
        None,
        Some(200),
        issues,
    );
    let runtime = validate_string(
        object.get("runtime"),
        &child(path, "runtime"),
        false,
        None,
        None,
        Some(200),
        issues,
    );
    let browser = validate_string(
        object.get("browser"),
        &child(path, "browser"),
        false,
        None,
        None,
        Some(200),
        issues,
    );
    let app_version = validate_string(
        object.get("appVersion"),
        &child(path, "appVersion"),
        false,
        None,
        None,
        Some(200),
        issues,
    );
    let deployment = validate_string(
        object.get("deployment"),
        &child(path, "deployment"),
        false,
        None,
        None,
        Some(200),
        issues,
    );
    let dependencies = validate_string(
        object.get("dependencies"),
        &child(path, "dependencies"),
        false,
        None,
        None,
        Some(1_000),
        issues,
    );
    Some(EnvironmentDetails {
        os: os?,
        runtime: runtime?,
        browser: browser?,
        app_version: app_version?,
        deployment: deployment?,
        dependencies: dependencies?,
    })
}

fn parse_report_source(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<ReportSource> {
    let object = validate_object(value, path, issues)?;
    let section_names = validate_array(
        object.get("sectionNames"),
        &child(path, "sectionNames"),
        20,
        issues,
    )
    .map(|items| {
        items
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                validate_string(
                    Some(item),
                    &child_index(&child(path, "sectionNames"), index),
                    false,
                    None,
                    None,
                    Some(200),
                    issues,
                )
            })
            .collect()
    })
    .unwrap_or_default();
    let analyzed_at = validate_string(
        object.get("analyzedAt"),
        &child(path, "analyzedAt"),
        false,
        Some(1),
        None,
        Some(64),
        issues,
    );
    let error_count = validate_number(
        object.get("errorCount"),
        &child(path, "errorCount"),
        Some(0.0),
        Some(1_000_000.0),
        true,
        issues,
    );
    let warning_count = validate_number(
        object.get("warningCount"),
        &child(path, "warningCount"),
        Some(0.0),
        Some(1_000_000.0),
        true,
        issues,
    );
    Some(ReportSource {
        section_names,
        analyzed_at: analyzed_at?,
        error_count: error_count? as usize,
        warning_count: warning_count? as usize,
    })
}

fn parse_report(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<ReportDraft> {
    let object = validate_object(value, path, issues)?;
    let version = validate_literal_one(object.get("version"), &child(path, "version"), issues);
    let title = validate_string(
        object.get("title"),
        &child(path, "title"),
        true,
        Some(1),
        Some("A bug title is required."),
        Some(200),
        issues,
    );
    let summary = validate_string(
        object.get("summary"),
        &child(path, "summary"),
        false,
        None,
        None,
        Some(8_000),
        issues,
    );
    let category = validate_enum(
        object.get("category"),
        &child(path, "category"),
        &[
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
        ],
        issues,
    );
    let error_message = validate_string(
        object.get("errorMessage"),
        &child(path, "errorMessage"),
        false,
        None,
        None,
        Some(12_000),
        issues,
    );
    let stack_trace = validate_string(
        object.get("stackTrace"),
        &child(path, "stackTrace"),
        false,
        None,
        None,
        Some(50_000),
        issues,
    );
    let reproduction_steps = validate_array(
        object.get("reproductionSteps"),
        &child(path, "reproductionSteps"),
        20,
        issues,
    )
    .map(|items| {
        items
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                validate_string(
                    Some(item),
                    &child_index(&child(path, "reproductionSteps"), index),
                    false,
                    None,
                    None,
                    Some(2_000),
                    issues,
                )
            })
            .collect()
    })
    .unwrap_or_default();
    let expected_behavior = validate_string(
        object.get("expectedBehavior"),
        &child(path, "expectedBehavior"),
        false,
        None,
        None,
        Some(5_000),
        issues,
    );
    let actual_behavior = validate_string(
        object.get("actualBehavior"),
        &child(path, "actualBehavior"),
        false,
        None,
        None,
        Some(5_000),
        issues,
    );
    let environment = parse_environment(
        object.get("environment"),
        &child(path, "environment"),
        issues,
    );
    let notes = validate_string(
        object.get("notes"),
        &child(path, "notes"),
        false,
        None,
        None,
        Some(12_000),
        issues,
    );
    let include_logs = validate_boolean(
        object.get("includeLogs"),
        &child(path, "includeLogs"),
        issues,
    );
    let included_section_ids = validate_array(
        object.get("includedSectionIds"),
        &child(path, "includedSectionIds"),
        20,
        issues,
    )
    .map(|items| {
        items
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                validate_string(
                    Some(item),
                    &child_index(&child(path, "includedSectionIds"), index),
                    false,
                    None,
                    None,
                    Some(100),
                    issues,
                )
            })
            .collect()
    })
    .unwrap_or_default();
    let created_at = validate_string(
        object.get("createdAt"),
        &child(path, "createdAt"),
        false,
        Some(1),
        None,
        Some(64),
        issues,
    );
    let updated_at = validate_string(
        object.get("updatedAt"),
        &child(path, "updatedAt"),
        false,
        Some(1),
        None,
        Some(64),
        issues,
    );
    let source = parse_report_source(object.get("source"), &child(path, "source"), issues);
    Some(ReportDraft {
        version: version?,
        title: title?,
        summary: summary?,
        category: parse_enum::<BugCategory>(&category?),
        error_message: error_message?,
        stack_trace: stack_trace?,
        reproduction_steps,
        expected_behavior: expected_behavior?,
        actual_behavior: actual_behavior?,
        environment: environment?,
        notes: notes?,
        include_logs: include_logs?,
        included_section_ids,
        created_at: created_at?,
        updated_at: updated_at?,
        source: source?,
    })
}

fn parse_share_log(
    value: &Value,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<SharedLog> {
    let object = validate_object(Some(value), path, issues)?;
    let name = validate_string(
        object.get("name"),
        &child(path, "name"),
        false,
        None,
        None,
        Some(120),
        issues,
    );
    let content = validate_string(
        object.get("content"),
        &child(path, "content"),
        false,
        None,
        None,
        Some(250_000),
        issues,
    );
    let redactions = validate_number(
        object.get("redactions"),
        &child(path, "redactions"),
        Some(0.0),
        Some(100_000.0),
        true,
        issues,
    );
    Some(SharedLog {
        name: name?,
        content: content?,
        redactions: redactions? as usize,
    })
}

fn parse_redaction_summary(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<RedactionSummary> {
    let object = validate_object(value, path, issues)?;
    let detected = validate_number(
        object.get("detected"),
        &child(path, "detected"),
        Some(0.0),
        Some(1_000_000.0),
        true,
        issues,
    );
    let redacted = validate_number(
        object.get("redacted"),
        &child(path, "redacted"),
        Some(0.0),
        Some(1_000_000.0),
        true,
        issues,
    );
    let kept = validate_number(
        object.get("kept"),
        &child(path, "kept"),
        Some(0.0),
        Some(1_000_000.0),
        true,
        issues,
    );
    let by_category = parse_number_record(
        object.get("byCategory"),
        &child(path, "byCategory"),
        40,
        issues,
    );
    let placeholders = validate_array(
        object.get("placeholders"),
        &child(path, "placeholders"),
        100,
        issues,
    )
    .map(|items| {
        items
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                let item_path = child_index(&child(path, "placeholders"), index);
                let entry = validate_object(Some(item), &item_path, issues)?;
                let placeholder = validate_string(
                    entry.get("placeholder"),
                    &child(&item_path, "placeholder"),
                    false,
                    None,
                    None,
                    Some(120),
                    issues,
                );
                let count = validate_number(
                    entry.get("count"),
                    &child(&item_path, "count"),
                    Some(0.0),
                    Some(1_000_000.0),
                    true,
                    issues,
                );
                Some(crate::types::PlaceholderCount {
                    placeholder: placeholder?,
                    count: count? as usize,
                })
            })
            .collect()
    })
    .unwrap_or_default();
    Some(RedactionSummary {
        detected: detected? as usize,
        redacted: redacted? as usize,
        kept: kept? as usize,
        by_category,
        placeholders,
        report_fields: None,
    })
}

fn parse_number_record(
    value: Option<&Value>,
    path: &[String],
    key_max: usize,
    issues: &mut Vec<ValidationIssue>,
) -> BTreeMap<String, usize> {
    let object = validate_object(value, path, issues);
    let Some(object) = object else {
        return BTreeMap::new();
    };
    let mut output = BTreeMap::new();
    for (key, entry) in object {
        if js::utf16_len(key) > key_max {
            issues.push(ValidationIssue::new(
                child(path, key),
                "Invalid key in record",
            ));
            continue;
        }
        if let Some(number) = validate_number(
            Some(entry),
            &child(path, key),
            Some(0.0),
            Some(1_000_000.0),
            true,
            issues,
        ) {
            output.insert(key.clone(), number as usize);
        }
    }
    output
}

/// Parsed share request (the inferred type of `shareRequestSchema`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareRequest {
    pub report: ReportDraft,
    pub logs: Vec<SharedLog>,
    pub redaction_summary: RedactionSummary,
    pub custom_patterns: Vec<CustomPattern>,
}

/// Validate a share request, including the cross-field refinements.
pub fn validate_share_request(value: &Value) -> Result<ShareRequest, Vec<ValidationIssue>> {
    let mut issues = Vec::new();
    let Some(object) = validate_object(Some(value), &[], &mut issues) else {
        return Err(issues);
    };
    let report = parse_report(object.get("report"), &child(&[], "report"), &mut issues);
    let logs = match validate_array(object.get("logs"), &child(&[], "logs"), 12, &mut issues) {
        Some(items) => items
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                parse_share_log(item, &child_index(&child(&[], "logs"), index), &mut issues)
            })
            .collect::<Vec<SharedLog>>(),
        None => Vec::new(),
    };
    let redaction_summary = parse_redaction_summary(
        object.get("redactionSummary"),
        &child(&[], "redactionSummary"),
        &mut issues,
    );
    let custom_patterns = match object.get("customPatterns") {
        None => Vec::new(),
        Some(value) => validate_array(Some(value), &child(&[], "customPatterns"), 20, &mut issues)
            .map(|items| {
                items
                    .iter()
                    .enumerate()
                    .filter_map(|(index, item)| {
                        parse_custom_pattern(
                            item,
                            &child_index(&child(&[], "customPatterns"), index),
                            &mut issues,
                        )
                    })
                    .collect::<Vec<CustomPattern>>()
            })
            .unwrap_or_default(),
    };

    // Zod's superRefine only runs when the base object parsed successfully.
    if issues.is_empty() {
        let report = report.as_ref().expect("issues are empty, so report parsed");
        let total_log_chars: usize = logs.iter().map(|log| js::utf16_len(&log.content)).sum();
        if total_log_chars > 250_000 * 2 {
            issues.push(ValidationIssue::new(
                child(&[], "logs"),
                "Combined log content is too large to publish. Include fewer sections.",
            ));
        }
        if report.include_logs && logs.is_empty() {
            issues.push(ValidationIssue::new(
                child(&[], "logs"),
                "The report includes logs, but no sanitized log sections were supplied.",
            ));
        }
        if logs.iter().any(|log| js::trim(&log.content).is_empty()) {
            issues.push(ValidationIssue::new(
                child(&[], "logs"),
                "Empty log sections cannot be published.",
            ));
        }
    }

    if !issues.is_empty() {
        return Err(issues);
    }
    Ok(ShareRequest {
        report: report.expect("validated report"),
        logs,
        redaction_summary: redaction_summary.expect("validated redaction summary"),
        custom_patterns,
    })
}

fn parse_file_preferences(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<FilePreferences> {
    let object = validate_object(value, path, issues)?;
    let max_file_size_mb = validate_number(
        object.get("maxFileSizeMb"),
        &child(path, "maxFileSizeMb"),
        Some(0.25),
        Some(5.0),
        false,
        issues,
    );
    let max_total_size_mb = validate_number(
        object.get("maxTotalSizeMb"),
        &child(path, "maxTotalSizeMb"),
        Some(1.0),
        Some(12.0),
        false,
        issues,
    );
    let max_sections = validate_number(
        object.get("maxSections"),
        &child(path, "maxSections"),
        Some(1.0),
        Some(20.0),
        true,
        issues,
    );
    Some(FilePreferences {
        max_file_size_mb: max_file_size_mb?,
        max_total_size_mb: max_total_size_mb?,
        max_sections: max_sections? as usize,
    })
}

fn parse_redaction_preferences(
    value: Option<&Value>,
    path: &[String],
    issues: &mut Vec<ValidationIssue>,
) -> Option<RedactionPreferences> {
    let object = validate_object(value, path, issues)?;
    let emails = validate_boolean(object.get("emails"), &child(path, "emails"), issues);
    let passwords = validate_boolean(object.get("passwords"), &child(path, "passwords"), issues);
    let api_keys = validate_boolean(object.get("apiKeys"), &child(path, "apiKeys"), issues);
    let bearer_tokens = validate_boolean(
        object.get("bearerTokens"),
        &child(path, "bearerTokens"),
        issues,
    );
    let private_keys = validate_boolean(
        object.get("privateKeys"),
        &child(path, "privateKeys"),
        issues,
    );
    let connection_strings = validate_boolean(
        object.get("connectionStrings"),
        &child(path, "connectionStrings"),
        issues,
    );
    let cloud_credentials = validate_boolean(
        object.get("cloudCredentials"),
        &child(path, "cloudCredentials"),
        issues,
    );
    let high_entropy = validate_boolean(
        object.get("highEntropy"),
        &child(path, "highEntropy"),
        issues,
    );
    let custom_patterns = validate_array(
        object.get("customPatterns"),
        &child(path, "customPatterns"),
        20,
        issues,
    )
    .map(|items| {
        items
            .iter()
            .enumerate()
            .filter_map(|(index, item)| {
                parse_custom_pattern(
                    item,
                    &child_index(&child(path, "customPatterns"), index),
                    issues,
                )
            })
            .collect::<Vec<CustomPattern>>()
    })
    .unwrap_or_default();
    Some(RedactionPreferences {
        emails: emails?,
        passwords: passwords?,
        api_keys: api_keys?,
        bearer_tokens: bearer_tokens?,
        private_keys: private_keys?,
        connection_strings: connection_strings?,
        cloud_credentials: cloud_credentials?,
        high_entropy: high_entropy?,
        custom_patterns,
    })
}

/// Validate `appSettingsSchema`.
pub fn validate_app_settings(value: &Value) -> Result<AppSettings, Vec<ValidationIssue>> {
    let mut issues = Vec::new();
    let parsed = (|| {
        let object = validate_object(Some(value), &[], &mut issues)?;
        let version =
            validate_literal_one(object.get("version"), &child(&[], "version"), &mut issues);
        let theme = validate_enum(
            object.get("theme"),
            &child(&[], "theme"),
            &["system", "light", "dark"],
            &mut issues,
        );
        let redaction = parse_redaction_preferences(
            object.get("redaction"),
            &child(&[], "redaction"),
            &mut issues,
        );
        let files = parse_file_preferences(object.get("files"), &child(&[], "files"), &mut issues);
        let show_line_numbers = validate_boolean(
            object.get("showLineNumbers"),
            &child(&[], "showLineNumbers"),
            &mut issues,
        );
        Some(AppSettings {
            version: version?,
            theme: parse_enum::<ThemePreference>(&theme?),
            redaction: redaction?,
            files: files?,
            show_line_numbers: show_line_numbers?,
        })
    })();
    match (parsed, issues.is_empty()) {
        (Some(settings), true) => Ok(settings),
        (_, false) => Err(issues),
        (None, true) => Err(vec![ValidationIssue::new(vec![], "Invalid settings.")]),
    }
}

/// `DEFAULT_SETTINGS` from `lib/constants.ts`.
pub fn default_settings() -> AppSettings {
    AppSettings {
        version: 1,
        theme: ThemePreference::System,
        redaction: RedactionPreferences {
            emails: true,
            passwords: true,
            api_keys: true,
            bearer_tokens: true,
            private_keys: true,
            connection_strings: true,
            cloud_credentials: true,
            high_entropy: true,
            custom_patterns: Vec::new(),
        },
        files: FilePreferences {
            max_file_size_mb: 2.0,
            max_total_size_mb: 8.0,
            max_sections: 10,
        },
        show_line_numbers: true,
    }
}

fn clamp(value: f64, min: f64, max: f64) -> f64 {
    max.min(min.max(value))
}

/// `normalizeSettings` from `lib/validation.ts`.
pub fn normalize_settings(raw: &Value) -> AppSettings {
    if let Ok(settings) = validate_app_settings(raw) {
        return settings;
    }

    let fallback = raw.as_object();
    let redaction = fallback
        .and_then(|object| object.get("redaction"))
        .and_then(Value::as_object);
    let files = fallback
        .and_then(|object| object.get("files"))
        .and_then(Value::as_object);

    let boolean_or = |object: Option<&Map<String, Value>>, key: &str, fallback: bool| {
        object
            .and_then(|object| object.get(key))
            .and_then(Value::as_bool)
            .unwrap_or(fallback)
    };

    let theme = match fallback
        .and_then(|object| object.get("theme"))
        .and_then(Value::as_str)
    {
        Some("light") => ThemePreference::Light,
        Some("dark") => ThemePreference::Dark,
        _ => ThemePreference::System,
    };

    let custom_patterns = redaction
        .and_then(|object| object.get("customPatterns"))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| validate_custom_pattern_schema(item).ok())
                .take(20)
                .collect::<Vec<CustomPattern>>()
        })
        .unwrap_or_default();

    let number_or = |object: Option<&Map<String, Value>>, key: &str, fallback: f64| {
        object
            .and_then(|object| object.get(key))
            .and_then(Value::as_f64)
            .unwrap_or(fallback)
    };

    let candidate = AppSettings {
        version: 1,
        theme,
        redaction: RedactionPreferences {
            emails: boolean_or(redaction, "emails", true),
            passwords: boolean_or(redaction, "passwords", true),
            api_keys: boolean_or(redaction, "apiKeys", true),
            bearer_tokens: boolean_or(redaction, "bearerTokens", true),
            private_keys: boolean_or(redaction, "privateKeys", true),
            connection_strings: boolean_or(redaction, "connectionStrings", true),
            cloud_credentials: boolean_or(redaction, "cloudCredentials", true),
            high_entropy: boolean_or(redaction, "highEntropy", true),
            custom_patterns,
        },
        files: FilePreferences {
            max_file_size_mb: clamp(number_or(files, "maxFileSizeMb", 2.0), 0.25, 5.0),
            max_total_size_mb: clamp(number_or(files, "maxTotalSizeMb", 8.0), 1.0, 12.0),
            max_sections: clamp(number_or(files, "maxSections", 10.0).round(), 1.0, 20.0) as usize,
        },
        show_line_numbers: boolean_or(fallback, "showLineNumbers", true),
    };

    let candidate_value = serde_json::to_value(&candidate).expect("settings serialize");
    validate_app_settings(&candidate_value).unwrap_or_else(|_| default_settings())
}

/// Validate a custom pattern on its own.
pub fn validate_custom_pattern_schema(
    value: &Value,
) -> Result<CustomPattern, Vec<ValidationIssue>> {
    let mut issues = Vec::new();
    let parsed = parse_custom_pattern(value, &[], &mut issues);
    match (parsed, issues.is_empty()) {
        (Some(pattern), true) => Ok(pattern),
        (_, false) => Err(issues),
        (None, true) => Err(vec![ValidationIssue::new(vec![], "Invalid pattern.")]),
    }
}

/// Validate a report identifier.
pub fn validate_report_id(value: &str) -> Result<String, Vec<ValidationIssue>> {
    let valid = (16..=64).contains(&value.len())
        && value.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '_' || character == '-'
        });
    if valid {
        Ok(value.to_string())
    } else {
        Err(vec![ValidationIssue::new(
            vec![],
            "Invalid report identifier.",
        )])
    }
}

/// Validate a delete token.
pub fn validate_delete_token(value: &str) -> Result<String, Vec<ValidationIssue>> {
    let length = js::utf16_len(value);
    if length < 20 {
        return Err(vec![ValidationIssue::new(
            vec![],
            "Too small: expected string to have >=20 characters",
        )]);
    }
    if length > 200 {
        return Err(vec![ValidationIssue::new(
            vec![],
            "Too big: expected string to have <=200 characters",
        )]);
    }
    Ok(value.to_string())
}
