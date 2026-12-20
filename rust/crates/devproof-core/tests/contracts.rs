//! Differential contract tests.
//!
//! `rust/fixtures/contracts.json` is recorded by the TypeScript implementation
//! (`scripts/contract-fixtures.test.ts`). Each entry is deserialized into its
//! Rust type and re-serialized; the result must match the recorded JSON.
//!
//! Object key order is not part of the contract (the TypeScript objects and the
//! Rust `BTreeMap`s order keys differently), so comparison is on
//! `serde_json::Value`. Numbers are compared after normalization to `f64`
//! because the TypeScript contract uses `number` for both integers and
//! decimals (for example `maxFileSizeMb: 2` versus Rust's `2.0`).

use devproof_core::{
    AnalysisResult, AppSettings, DraftState, RedactionResult, ReportDraft, SecretScanResult,
    ShareRecord, ShareResponse, SharedReportPayload,
};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{Number, Value};
use std::fs;
use std::path::Path;

fn fixture() -> Value {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/contracts.json");
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
    serde_json::from_str(&text).expect("fixture must be valid JSON")
}

fn normalize(value: &Value) -> Value {
    match value {
        Value::Number(number) => {
            let float = number.as_f64().expect("contract numbers are finite");
            Value::Number(Number::from_f64(float).expect("finite number"))
        }
        Value::Array(items) => Value::Array(items.iter().map(normalize).collect()),
        Value::Object(entries) => Value::Object(
            entries
                .iter()
                .map(|(key, entry)| (key.clone(), normalize(entry)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn assert_replays<T>(fixtures: &Value, key: &str)
where
    T: DeserializeOwned + Serialize,
{
    let recorded = fixtures
        .get(key)
        .unwrap_or_else(|| panic!("fixture is missing `{key}`"));
    let typed: T = serde_json::from_value(recorded.clone())
        .unwrap_or_else(|error| panic!("Rust could not deserialize `{key}`: {error}"));
    let round_tripped = serde_json::to_value(&typed).expect("serialization cannot fail");
    assert_eq!(
        normalize(&round_tripped),
        normalize(recorded),
        "`{key}` changed when round-tripped through Rust"
    );
}

#[test]
fn every_recorded_contract_replays() {
    let fixtures = fixture();
    assert_replays::<AnalysisResult>(&fixtures, "analysis");
    assert_replays::<SecretScanResult>(&fixtures, "scan");
    assert_replays::<RedactionResult>(&fixtures, "redaction");
    assert_replays::<ReportDraft>(&fixtures, "report");
    assert_replays::<SharedReportPayload>(&fixtures, "sharedReport");
    assert_replays::<AppSettings>(&fixtures, "settings");
    assert_replays::<DraftState>(&fixtures, "draft");
    assert_replays::<ShareRecord>(&fixtures, "shareRecord");
    assert_replays::<ShareResponse>(&fixtures, "shareResponse");
}

#[test]
fn no_recorded_contract_is_unchecked() {
    let fixtures = fixture();
    let checked = [
        "analysis",
        "scan",
        "redaction",
        "report",
        "sharedReport",
        "settings",
        "draft",
        "shareRecord",
        "shareResponse",
    ];
    let recorded: Vec<&str> = fixtures
        .as_object()
        .expect("fixture is an object")
        .keys()
        .map(String::as_str)
        .collect();
    let mut recorded_sorted = recorded.clone();
    recorded_sorted.sort_unstable();
    let mut checked_sorted = checked.to_vec();
    checked_sorted.sort_unstable();
    assert_eq!(recorded_sorted, checked_sorted);
}

#[test]
fn optional_presence_is_preserved() {
    let fixtures = fixture();
    let recorded = &fixtures["analysis"];
    let analysis: AnalysisResult = serde_json::from_value(recorded.clone()).unwrap();
    let round_tripped = serde_json::to_value(&analysis).unwrap();

    // The analyzer always emits stackTrace as a string, even when empty. Assert
    // presence and value, not just absence (the general round-trip test covers
    // absent optional keys).
    assert_eq!(round_tripped.get("stackTrace"), recorded.get("stackTrace"));
    assert_eq!(
        round_tripped.get("primaryErrorId"),
        recorded.get("primaryErrorId")
    );
    assert_eq!(
        round_tripped.get("exceptionType"),
        recorded.get("exceptionType")
    );
}
