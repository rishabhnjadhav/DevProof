//! Redaction, ported from `lib/redact.ts`.
//!
//! Matches carry JavaScript UTF-16 offsets. Slicing converts those offsets
//! back to byte boundaries; a boundary inside a surrogate pair (impossible for
//! regex matches) would be replaced rather than panicking.

use crate::js;
use crate::types::{
    LogSection, RedactionDecision, RedactionResult, RedactionSummary, SanitizedSection, SecretMatch,
};
use indexmap::IndexMap;
use std::collections::{BTreeMap, HashMap};

/// Output of redacting one string.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct RedactedText {
    pub content: String,
    pub redactions: usize,
    pub placeholders: BTreeMap<String, usize>,
}

/// `isRedacted` from `lib/redact.ts`.
pub fn is_redacted(matched: &SecretMatch, decisions: &BTreeMap<String, RedactionDecision>) -> bool {
    decisions.get(&matched.id) != Some(&RedactionDecision::Keep)
}

/// Split matches into those that will be redacted and those kept.
pub fn effective_matches<'a>(
    matches: &'a [SecretMatch],
    decisions: &BTreeMap<String, RedactionDecision>,
) -> (Vec<&'a SecretMatch>, Vec<&'a SecretMatch>) {
    let mut redacted = Vec::new();
    let mut kept = Vec::new();
    for matched in matches {
        if is_redacted(matched, decisions) {
            redacted.push(matched);
        } else {
            kept.push(matched);
        }
    }
    (redacted, kept)
}

/// `redactText` from `lib/redact.ts`.
pub fn redact_text<'a>(
    text: &str,
    matches: impl IntoIterator<Item = &'a SecretMatch>,
    decisions: &BTreeMap<String, RedactionDecision>,
) -> RedactedText {
    let mut placeholders: BTreeMap<String, usize> = BTreeMap::new();
    let mut applicable: Vec<&SecretMatch> = matches
        .into_iter()
        .filter(|matched| is_redacted(matched, decisions))
        .collect();
    applicable.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| b.end.cmp(&a.end)));

    if applicable.is_empty() {
        return RedactedText {
            content: text.to_string(),
            redactions: 0,
            placeholders,
        };
    }

    let text_length = js::utf16_len(text);
    let mut cursor = 0;
    let mut output = String::with_capacity(text.len());
    let mut redactions = 0;
    let mut last_end: Option<usize> = None;

    for matched in applicable {
        if matched.start < cursor || last_end.is_some_and(|last| matched.start < last) {
            continue;
        }
        if matched.end > text_length || matched.end <= matched.start {
            continue;
        }
        output.push_str(&js::slice_utf16_lossy(text, cursor, matched.start));
        output.push_str(&matched.placeholder);
        cursor = matched.end;
        last_end = Some(matched.end);
        redactions += 1;
        *placeholders.entry(matched.placeholder.clone()).or_insert(0) += 1;
    }

    output.push_str(&js::slice_utf16_lossy(text, cursor, text_length));
    RedactedText {
        content: output,
        redactions,
        placeholders,
    }
}

/// `redactSections` from `lib/redact.ts`.
pub fn redact_sections(
    sections: &[LogSection],
    matches: &[SecretMatch],
    decisions: &BTreeMap<String, RedactionDecision>,
) -> RedactionResult {
    let mut by_section: HashMap<&str, Vec<&SecretMatch>> = HashMap::new();
    for matched in matches {
        by_section
            .entry(matched.section_id.as_str())
            .or_default()
            .push(matched);
    }

    let mut sanitized_sections: Vec<SanitizedSection> = Vec::new();
    let mut by_category: IndexMap<String, usize> = IndexMap::new();
    let mut placeholder_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut redacted = 0;

    for section in sections {
        let section_matches = by_section
            .get(section.id.as_str())
            .cloned()
            .unwrap_or_default();
        let result = redact_text(
            section.content.as_str(),
            section_matches.iter().copied(),
            decisions,
        );
        sanitized_sections.push(SanitizedSection {
            section_id: section.id.clone(),
            name: section.name.clone(),
            content: result.content,
            redactions: result.redactions,
        });
        redacted += result.redactions;
        for matched in &section_matches {
            if !is_redacted(matched, decisions) {
                continue;
            }
            *by_category
                .entry(secret_category_key(matched.category).to_string())
                .or_insert(0) += 1;
        }
        for (placeholder, count) in result.placeholders {
            *placeholder_counts.entry(placeholder).or_insert(0) += count;
        }
    }

    let mut placeholders: Vec<crate::types::PlaceholderCount> = placeholder_counts
        .into_iter()
        .map(|(placeholder, count)| crate::types::PlaceholderCount { placeholder, count })
        .collect();
    placeholders.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| js::locale_compare(&a.placeholder, &b.placeholder))
    });

    let summary = RedactionSummary {
        detected: matches.len(),
        redacted,
        kept: matches.len().saturating_sub(redacted),
        by_category,
        placeholders,
        report_fields: None,
    };

    let sanitized_text = sanitized_sections
        .iter()
        .map(|section| format!("# {}\n{}", section.name, section.content))
        .collect::<Vec<_>>()
        .join("\n\n");

    RedactionResult {
        sections: sanitized_sections,
        summary,
        sanitized_text,
    }
}

/// Count redacted and kept decisions.
pub fn count_decisions(
    matches: &[SecretMatch],
    decisions: &BTreeMap<String, RedactionDecision>,
) -> (usize, usize) {
    let mut redacted = 0;
    let mut kept = 0;
    for matched in matches {
        if is_redacted(matched, decisions) {
            redacted += 1;
        } else {
            kept += 1;
        }
    }
    (redacted, kept)
}

fn secret_category_key(category: crate::types::SecretCategory) -> &'static str {
    match category {
        crate::types::SecretCategory::Cloud => "cloud",
        crate::types::SecretCategory::Token => "token",
        crate::types::SecretCategory::Password => "password",
        crate::types::SecretCategory::PrivateKey => "private_key",
        crate::types::SecretCategory::Email => "email",
        crate::types::SecretCategory::Connection => "connection",
        crate::types::SecretCategory::Generic => "generic",
        crate::types::SecretCategory::Custom => "custom",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{SecretCategory, SecretSeverity};

    fn sample_match() -> SecretMatch {
        SecretMatch {
            id: "sec-1:s:aws-access-key:5:21".to_string(),
            pattern_id: "aws-access-key".to_string(),
            pattern_name: "AWS access key ID".to_string(),
            category: SecretCategory::Cloud,
            severity: SecretSeverity::High,
            section_id: "sec-1".to_string(),
            start: 5,
            end: 21,
            value: "AKIAIOSFODNN7EXAMPLE".to_string(),
            line: 1,
            column: 5,
            masked: "AKIA••••••••••••••LE".to_string(),
            placeholder: "[REDACTED:AWS_ACCESS_KEY]".to_string(),
            custom: false,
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
    fn redacts_matches_by_default() {
        let result = redact_text(
            "Key: AKIAIOSFODNN7EXAMPLE",
            [&sample_match()],
            &BTreeMap::new(),
        );
        assert!(result.content.contains("[REDACTED:AWS_ACCESS_KEY]"));
        assert!(!result.content.contains("AKIAIOSFODNN7EXAMPLE"));
        assert_eq!(result.redactions, 1);
    }

    #[test]
    fn keeps_matches_when_decided() {
        let mut decisions = BTreeMap::new();
        decisions.insert(sample_match().id, RedactionDecision::Keep);
        let result = redact_text("Key: AKIAIOSFODNN7EXAMPLE", [&sample_match()], &decisions);
        assert!(result.content.contains("AKIAIOSFODNN7EXAMPLE"));
        assert_eq!(result.redactions, 0);
    }

    #[test]
    fn redacted_by_default_but_not_when_kept() {
        assert!(is_redacted(&sample_match(), &BTreeMap::new()));
        let mut decisions = BTreeMap::new();
        decisions.insert(sample_match().id, RedactionDecision::Keep);
        assert!(!is_redacted(&sample_match(), &decisions));
    }

    #[test]
    fn redacts_sections_and_summarizes() {
        let result = redact_sections(
            &[section("Key: AKIAIOSFODNN7EXAMPLE")],
            &[sample_match()],
            &BTreeMap::new(),
        );
        assert!(result.sections[0]
            .content
            .contains("[REDACTED:AWS_ACCESS_KEY]"));
        assert_eq!(result.summary.redacted, 1);
        assert_eq!(result.summary.detected, 1);
        assert_eq!(result.summary.kept, 0);
        assert_eq!(result.summary.by_category.get("cloud"), Some(&1));
        assert!(result.sanitized_text.starts_with("# app.log\n"));
    }

    #[test]
    fn leaves_text_untouched_without_applicable_matches() {
        let text = "nothing to redact here";
        let result = redact_text(text, Vec::<&SecretMatch>::new(), &BTreeMap::new());
        assert_eq!(result.content, text);
        assert_eq!(result.redactions, 0);
    }
}
