//! Server-side share sanitization, ported from `lib/server/share.ts`.
//!
//! The client already sanitizes logs and report fields. This independent pass
//! always applies every built-in detector plus submitted custom patterns, and
//! nothing it can still identify as a secret is stored.

use crate::export::sanitize_report_fields;
use crate::js;
use crate::redact::redact_text;
use crate::secrets::{scan_secrets, validate_custom_pattern};
use crate::types::{
    LogSection, LogSource, RedactionPreferences, RedactionSummary, SharedLog, SharedReportPayload,
};
use crate::validation::ShareRequest;
use serde_json::Value;
use std::collections::BTreeMap;

/// Every built-in detector, with no custom patterns.
pub fn server_redaction_preferences() -> RedactionPreferences {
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

/// `stripControlCharacters` from `lib/utils.ts`.
pub fn strip_control_characters(value: &str) -> String {
    value
        .chars()
        .filter(|character| {
            let code = *character as u32;
            !matches!(code,
                0x0000..=0x0008 | 0x000B | 0x000C | 0x000E..=0x001F | 0x007F |
                0x202A..=0x202E | 0x2066..=0x2069)
        })
        .collect()
}

fn strip_deep(value: &mut Value) {
    match value {
        Value::String(text) => *text = strip_control_characters(text),
        Value::Array(items) => {
            for item in items {
                strip_deep(item);
            }
        }
        Value::Object(entries) => {
            for entry in entries.values_mut() {
                strip_deep(entry);
            }
        }
        _ => {}
    }
}

/// Sanitized payload plus the number of additional server-side redactions.
#[derive(Debug, Clone, PartialEq)]
pub struct SanitizedShare {
    pub payload: SharedReportPayload,
    pub server_redactions: usize,
}

fn log_section(id: String, name: String, content: String) -> LogSection {
    LogSection {
        id,
        name,
        source: LogSource::Paste,
        bytes: content.len(),
        content,
        // Internal only: not part of the stored payload.
        created_at: String::new(),
        file_name: None,
    }
}

/// `sanitizeShareRequest` from `lib/server/share.ts`.
pub fn sanitize_share_request(input: &ShareRequest) -> SanitizedShare {
    sanitize_share_request_at(input, &js::now_iso8601())
}

/// Sanitize with an explicit `sharedAt` timestamp (for deterministic tests).
pub fn sanitize_share_request_at(input: &ShareRequest, shared_at: &str) -> SanitizedShare {
    let custom_patterns: Vec<_> = input
        .custom_patterns
        .iter()
        .filter(|pattern| pattern.enabled)
        .filter(|pattern| validate_custom_pattern(&pattern.pattern, &pattern.flags).is_ok())
        .cloned()
        .collect();

    let mut preferences = server_redaction_preferences();
    preferences.custom_patterns = custom_patterns;

    let report_fields = sanitize_report_fields(&input.report, &preferences);
    let report = &report_fields.report;

    let mut log_sections: Vec<LogSection> = Vec::new();
    for (index, log) in input.logs.iter().enumerate() {
        log_sections.push(log_section(
            format!("log-{index}"),
            if log.name.is_empty() {
                format!("Log {}", index + 1)
            } else {
                log.name.clone()
            },
            log.content.clone(),
        ));
        log_sections.push(log_section(
            format!("name-{index}"),
            format!("Log {} name", index + 1),
            log.name.clone(),
        ));
    }

    let scan = scan_secrets(&log_sections, &preferences);
    let mut placeholders: BTreeMap<String, usize> = report_fields.placeholders.clone();

    let mut log_redactions = 0;
    let logs: Vec<SharedLog> = input
        .logs
        .iter()
        .enumerate()
        .map(|(index, log)| {
            let content_id = format!("log-{index}");
            let name_id = format!("name-{index}");
            let content_matches = scan
                .matches
                .iter()
                .filter(|matched| matched.section_id == content_id);
            let name_matches = scan
                .matches
                .iter()
                .filter(|matched| matched.section_id == name_id);
            let decisions = BTreeMap::new();
            let content_result = redact_text(&log.content, content_matches, &decisions);
            let name_result = redact_text(&log.name, name_matches, &decisions);
            log_redactions += content_result.redactions + name_result.redactions;
            for (placeholder, count) in content_result.placeholders {
                *placeholders.entry(placeholder).or_insert(0) += count;
            }
            for (placeholder, count) in name_result.placeholders {
                *placeholders.entry(placeholder).or_insert(0) += count;
            }
            SharedLog {
                name: if name_result.content.is_empty() {
                    format!("Log {}", index + 1)
                } else {
                    name_result.content
                },
                content: content_result.content,
                redactions: content_result.redactions + name_result.redactions,
            }
        })
        .collect();

    let detected = scan.matches.len() + report_fields.redactions;
    let mut placeholder_entries: Vec<crate::types::PlaceholderCount> = placeholders
        .into_iter()
        .map(|(placeholder, count)| crate::types::PlaceholderCount { placeholder, count })
        .collect();
    placeholder_entries.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| js::locale_compare(&a.placeholder, &b.placeholder))
    });
    let redaction_summary = RedactionSummary {
        detected,
        redacted: detected,
        kept: 0,
        by_category: scan.by_category.clone(),
        placeholders: placeholder_entries,
        report_fields: Some(report_fields.redactions),
    };

    let mut sanitized_report = report.clone();
    sanitized_report.include_logs = report.include_logs && !logs.is_empty();
    sanitized_report.included_section_ids = if report.include_logs {
        report.included_section_ids.clone()
    } else {
        Vec::new()
    };

    let payload = SharedReportPayload {
        version: 1,
        report: sanitized_report,
        logs: if report.include_logs {
            logs
        } else {
            Vec::new()
        },
        redaction_summary,
        shared_at: shared_at.to_string(),
    };

    let mut value = serde_json::to_value(&payload).expect("payload serializes");
    strip_deep(&mut value);
    let payload: SharedReportPayload =
        serde_json::from_value(value).expect("stripped payload deserializes");

    SanitizedShare {
        payload,
        server_redactions: log_redactions + report_fields.redactions,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_control_and_bidi_characters() {
        assert_eq!(strip_control_characters("a\u{0000}b\u{0007}c"), "abc");
        assert_eq!(strip_control_characters("a\u{202E}b\u{2066}c"), "abc");
        assert_eq!(strip_control_characters("keep\n\ttext"), "keep\n\ttext");
    }

    #[test]
    fn server_preferences_enable_every_builtin() {
        let preferences = server_redaction_preferences();
        assert!(preferences.emails);
        assert!(preferences.private_keys);
        assert!(preferences.high_entropy);
        assert!(preferences.custom_patterns.is_empty());
    }
}
