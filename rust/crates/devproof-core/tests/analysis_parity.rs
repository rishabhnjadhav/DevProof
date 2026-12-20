//! Differential test for the analysis engine.
//!
//! `rust/fixtures/analysis-corpus.json` is recorded by the TypeScript
//! implementation (`scripts/analysis-fixtures.test.ts`). Every case is
//! replayed through `analyze_logs_at` and the complete result is compared,
//! including array order and optional-field presence.

use devproof_core::{analyze_logs_at, AnalysisResult, LogSection};
use serde::Deserialize;
use std::collections::HashSet;
use std::fs;
use std::path::Path;

mod support;

use support::assert_json_eq;

#[derive(Deserialize)]
struct Case {
    name: String,
    sections: Vec<LogSection>,
    result: AnalysisResult,
}

fn load_corpus() -> Vec<Case> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/analysis-corpus.json");
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
    serde_json::from_str(&text).expect("analysis corpus must be valid JSON")
}

#[test]
fn matches_recorded_typescript_analysis() {
    let cases = load_corpus();
    assert!(!cases.is_empty(), "the corpus must not be empty");
    let mut names = HashSet::new();
    for case in cases {
        assert!(
            names.insert(case.name.clone()),
            "duplicate case {}",
            case.name
        );
        let actual = analyze_logs_at(&case.sections, &case.result.analyzed_at);
        let expected_value = serde_json::to_value(&case.result).expect("serialize expected");
        let actual_value = serde_json::to_value(&actual).expect("serialize actual");
        assert_json_eq(
            &expected_value,
            &actual_value,
            &format!("analysis case `{}`", case.name),
        );
    }
}
