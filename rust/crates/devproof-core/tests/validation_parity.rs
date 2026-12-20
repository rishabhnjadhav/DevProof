//! Differential test for validation.
//!
//! `rust/fixtures/validation-corpus.json` is recorded from the Zod schemas by
//! `scripts/validation-fixtures.test.ts`. It covers parsed output, issue paths,
//! messages and ordering.

mod support;

use devproof_core::validation::{
    normalize_settings, validate_custom_pattern_schema, validate_delete_token, validate_report_id,
    validate_share_request,
};
use serde_json::Value;
use std::fs;
use std::path::Path;
use support::assert_json_eq;

fn fixture() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/validation-corpus.json");
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
    serde_json::from_str(&text).expect("validation corpus must be valid JSON")
}

fn capture_issues(issues: Vec<devproof_core::ValidationIssue>) -> Value {
    serde_json::to_value(issues).expect("issues serialize")
}

#[test]
fn share_requests_match_zod() {
    let fixtures = fixture();
    for case in fixtures["share"].as_array().expect("share cases") {
        let name = case["name"].as_str().expect("case name");
        let input = &case["input"];
        let expected = &case["expected"];
        let result = validate_share_request(input);
        let actual = match (&result, expected["ok"].as_bool().expect("expected ok")) {
            (Ok(request), true) => serde_json::json!({
                "ok": true,
                "data": serde_json::to_value(request).expect("request serializes"),
            }),
            (Err(issues), false) => serde_json::json!({
                "ok": false,
                "issues": capture_issues(issues.clone()),
            }),
            _ => panic!("share case `{name}`: success/failure mismatch"),
        };
        assert_json_eq(expected, &actual, &format!("share case `{name}`"));
    }
}

#[test]
fn settings_normalization_matches_zod() {
    let fixtures = fixture();
    for case in fixtures["settings"].as_array().expect("settings cases") {
        let name = case["name"].as_str().expect("case name");
        let actual = serde_json::to_value(normalize_settings(&case["input"])).expect("settings");
        assert_json_eq(
            &case["expected"],
            &actual,
            &format!("settings case `{name}`"),
        );
    }
}

#[test]
fn custom_patterns_match_zod() {
    let fixtures = fixture();
    for case in fixtures["customPatterns"]
        .as_array()
        .expect("pattern cases")
    {
        let name = case["name"].as_str().expect("case name");
        let expected = &case["expected"];
        let actual = match validate_custom_pattern_schema(&case["input"]) {
            Ok(pattern) => serde_json::json!({
                "ok": true,
                "data": serde_json::to_value(pattern).expect("pattern serializes"),
            }),
            Err(issues) => serde_json::json!({
                "ok": false,
                "issues": capture_issues(issues),
            }),
        };
        assert_json_eq(expected, &actual, &format!("custom pattern case `{name}`"));
    }
}

#[test]
fn report_ids_match_zod() {
    let fixtures = fixture();
    for case in fixtures["reportIds"].as_array().expect("id cases") {
        let input = case["input"].as_str().expect("id input");
        let expected = &case["expected"];
        let actual = match validate_report_id(input) {
            Ok(id) => serde_json::json!({ "ok": true, "data": id }),
            Err(issues) => serde_json::json!({ "ok": false, "issues": capture_issues(issues) }),
        };
        assert_json_eq(expected, &actual, &format!("report id {input:?}"));
    }
}

#[test]
fn delete_tokens_match_zod() {
    let fixtures = fixture();
    for case in fixtures["deleteTokens"].as_array().expect("token cases") {
        let input = case["input"].as_str().expect("token input");
        let expected = &case["expected"];
        let actual = match validate_delete_token(input) {
            Ok(token) => serde_json::json!({ "ok": true, "data": token }),
            Err(issues) => serde_json::json!({ "ok": false, "issues": capture_issues(issues) }),
        };
        assert_json_eq(
            expected,
            &actual,
            &format!("delete token of length {}", input.len()),
        );
    }
}
