//! Differential test for the analysis engine.
//!
//! `rust/fixtures/analysis-corpus.json` is recorded by the TypeScript
//! implementation (`scripts/analysis-fixtures.test.ts`). Every case is
//! replayed through `analyze_logs_at` and the complete result is compared,
//! including array order and optional-field presence.

use devproof_core::{analyze_logs_at, AnalysisResult, LogSection};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs;
use std::path::Path;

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

fn short(value: &Value) -> String {
    let text = value.to_string();
    let mut output: String = text.chars().take(240).collect();
    if output.len() < text.len() {
        output.push('…');
    }
    output
}

fn first_difference(expected: &Value, actual: &Value, path: &str) -> Option<String> {
    match (expected, actual) {
        (Value::Object(expected_map), Value::Object(actual_map)) => {
            let mut keys: Vec<&String> = expected_map.keys().chain(actual_map.keys()).collect();
            keys.sort_unstable();
            keys.dedup();
            for key in keys {
                match (expected_map.get(key), actual_map.get(key)) {
                    (Some(expected_value), Some(actual_value)) => {
                        if let Some(difference) =
                            first_difference(expected_value, actual_value, &format!("{path}.{key}"))
                        {
                            return Some(difference);
                        }
                    }
                    (Some(expected_value), None) => {
                        return Some(format!(
                            "{path}.{key}: missing in Rust; TypeScript has {}",
                            short(expected_value)
                        ));
                    }
                    (None, Some(actual_value)) => {
                        return Some(format!(
                            "{path}.{key}: unexpected in Rust: {}",
                            short(actual_value)
                        ));
                    }
                    (None, None) => {}
                }
            }
            None
        }
        (Value::Array(expected_items), Value::Array(actual_items)) => {
            if expected_items.len() != actual_items.len() {
                return Some(format!(
                    "{path}: array length TypeScript {} vs Rust {}",
                    expected_items.len(),
                    actual_items.len()
                ));
            }
            for (index, (expected_item, actual_item)) in
                expected_items.iter().zip(actual_items).enumerate()
            {
                if let Some(difference) =
                    first_difference(expected_item, actual_item, &format!("{path}[{index}]"))
                {
                    return Some(difference);
                }
            }
            None
        }
        (Value::Number(expected_number), Value::Number(actual_number)) => {
            let expected_float = expected_number.as_f64().expect("finite number");
            let actual_float = actual_number.as_f64().expect("finite number");
            if expected_float != actual_float {
                Some(format!(
                    "{path}: number TypeScript {expected_float} vs Rust {actual_float}"
                ))
            } else {
                None
            }
        }
        (expected_value, actual_value) => {
            if expected_value != actual_value {
                Some(format!(
                    "{path}: TypeScript {} vs Rust {}",
                    short(expected_value),
                    short(actual_value)
                ))
            } else {
                None
            }
        }
    }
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
        if let Some(difference) = first_difference(&expected_value, &actual_value, "result") {
            panic!(
                "analysis case `{}` differs from TypeScript:\n{difference}",
                case.name
            );
        }
    }
}
