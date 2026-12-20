//! Differential test for secret detection and redaction.
//!
//! `rust/fixtures/secrets-corpus.json` is recorded from the TypeScript engine
//! by `scripts/secrets-fixtures.test.ts`.

mod support;

use devproof_core::{
    redact_sections, redact_text, scan_secrets, test_custom_pattern, validate_custom_pattern,
    LogSection, RedactionDecision, RedactionPreferences, RedactionResult, SecretMatch,
    SecretScanResult,
};
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use support::assert_json_eq;

#[derive(Deserialize)]
struct ScanCase {
    name: String,
    sections: Vec<LogSection>,
    preferences: RedactionPreferences,
    expected: SecretScanResult,
}

#[derive(Deserialize)]
struct RedactionCase {
    name: String,
    sections: Vec<LogSection>,
    matches: Vec<SecretMatch>,
    decisions: BTreeMap<String, RedactionDecision>,
    expected: RedactionResult,
}

#[derive(Deserialize)]
struct CustomTest {
    name: String,
    pattern: String,
    flags: String,
    sample: String,
    expected: Value,
}

#[derive(Deserialize)]
struct PatternValidation {
    name: String,
    pattern: String,
    flags: String,
    expected: Value,
}

#[derive(Deserialize)]
struct RedactTextCase {
    name: String,
    text: String,
    matches: Vec<SecretMatch>,
    decisions: BTreeMap<String, RedactionDecision>,
    expected: Value,
}

/// Rebuild credential-shaped values from the fixture's non-secret recipe.
/// The repository never stores the complete assembled value.
fn expand_templates(value: &mut Value, templates: &serde_json::Map<String, Value>) {
    match value {
        Value::String(text) => {
            for (token, recipe) in templates {
                if !text.contains(token.as_str()) {
                    continue;
                }
                let separator = recipe
                    .get("separator")
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let assembled = recipe
                    .get("parts")
                    .and_then(Value::as_array)
                    .map(|parts| {
                        parts
                            .iter()
                            .filter_map(Value::as_str)
                            .collect::<Vec<_>>()
                            .join(separator)
                    })
                    .unwrap_or_default();
                *text = text.replace(token.as_str(), &assembled);
            }
        }
        Value::Array(items) => {
            for item in items {
                expand_templates(item, templates);
            }
        }
        Value::Object(entries) => {
            for entry in entries.values_mut() {
                expand_templates(entry, templates);
            }
        }
        _ => {}
    }
}

fn fixture() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/secrets-corpus.json");
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
    let mut value: Value = serde_json::from_str(&text).expect("secrets corpus must be valid JSON");
    if let Some(templates) = value.get("templates").and_then(Value::as_object).cloned() {
        if let Some(root) = value.as_object_mut() {
            for (key, entry) in root.iter_mut() {
                if key != "templates" {
                    expand_templates(entry, &templates);
                }
            }
        }
    }
    value
}

fn cases<T: for<'de> Deserialize<'de>>(fixtures: &Value, key: &str) -> Vec<T> {
    serde_json::from_value(fixtures[key].clone()).unwrap_or_else(|error| {
        panic!("could not read `{key}` cases: {error}");
    })
}

#[test]
fn secret_scans_match_typescript() {
    let fixtures = fixture();
    for case in cases::<ScanCase>(&fixtures, "scans") {
        let actual = scan_secrets(&case.sections, &case.preferences);
        let expected = serde_json::to_value(&case.expected).expect("expected serializes");
        let actual = serde_json::to_value(&actual).expect("actual serializes");
        assert_json_eq(&expected, &actual, &format!("scan case `{}`", case.name));
    }
}

#[test]
fn redactions_match_typescript() {
    let fixtures = fixture();
    for case in cases::<RedactionCase>(&fixtures, "redactions") {
        let actual = redact_sections(&case.sections, &case.matches, &case.decisions);
        let expected = serde_json::to_value(&case.expected).expect("expected serializes");
        let actual = serde_json::to_value(&actual).expect("actual serializes");
        assert_json_eq(
            &expected,
            &actual,
            &format!("redaction case `{}`", case.name),
        );
    }
}

#[test]
fn redact_text_cases_match_typescript() {
    let fixtures = fixture();
    for case in cases::<RedactTextCase>(&fixtures, "redactTextCases") {
        let actual = redact_text(&case.text, case.matches.iter(), &case.decisions);
        let actual = serde_json::to_value(&actual).expect("actual serializes");
        assert_json_eq(
            &case.expected,
            &actual,
            &format!("redactText case `{}`", case.name),
        );
    }
}

fn assert_engine_error_case(
    context: &str,
    expected: &Value,
    ok: bool,
    error: Option<&str>,
    matches: Option<Vec<String>>,
) {
    let expected_ok = expected["ok"].as_bool().expect("expected ok");
    assert_eq!(ok, expected_ok, "{context}: success mismatch");
    if !expected_ok {
        let kind = expected["errorKind"].as_str().unwrap_or("validation");
        let error = error.unwrap_or_else(|| panic!("{context}: expected an error"));
        if kind == "validation" {
            assert_eq!(
                Some(error),
                expected["error"].as_str(),
                "{context}: error message mismatch"
            );
        } else {
            // V8 and regress word regex syntax errors differently. The outcome
            // is compared; the text is documented as engine-specific.
            assert!(!error.is_empty(), "{context}: empty engine error");
        }
    }
    if let Some(matches) = matches {
        assert_eq!(
            serde_json::to_value(matches).unwrap(),
            expected["matches"],
            "{context}: matches mismatch"
        );
    }
}

#[test]
fn custom_pattern_tests_match_typescript() {
    let fixtures = fixture();
    for case in cases::<CustomTest>(&fixtures, "customPatternTests") {
        let result = test_custom_pattern(&case.pattern, &case.flags, &case.sample);
        assert_engine_error_case(
            &format!("custom test `{}`", case.name),
            &case.expected,
            result.ok,
            result.error.as_deref(),
            Some(result.matches),
        );
    }
}

#[test]
fn pattern_validations_match_typescript() {
    let fixtures = fixture();
    for case in cases::<PatternValidation>(&fixtures, "patternValidations") {
        let result = validate_custom_pattern(&case.pattern, &case.flags);
        let expected_ok = case.expected["ok"].as_bool().expect("expected ok");
        assert_eq!(result.is_ok(), expected_ok, "validation `{}`", case.name);
        match result {
            Ok(flags) => assert_eq!(flags, case.expected["flags"].as_str().unwrap()),
            Err(error) => assert_engine_error_case(
                &format!("validation `{}`", case.name),
                &case.expected,
                false,
                Some(&error),
                None,
            ),
        }
    }
}
