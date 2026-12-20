//! Differential test for Markdown, JSON and standalone HTML exports.
//!
//! `rust/fixtures/export-corpus.json` is recorded from the TypeScript
//! implementation by `scripts/export-fixtures.test.ts`.

use devproof_core::{
    build_json, build_markdown, build_standalone_html, default_settings, ExportInput,
};
use serde::Deserialize;
use std::fs;
use std::path::Path;

#[derive(Deserialize)]
struct ExportCase {
    name: String,
    input: ExportInput,
    outputs: Outputs,
}

#[derive(Deserialize)]
struct Outputs {
    markdown: String,
    json: String,
    html: String,
}

fn fixture() -> Vec<ExportCase> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/export-corpus.json");
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
    serde_json::from_str(&text).expect("export corpus must be valid JSON")
}

fn assert_same_string(expected: &str, actual: &str, context: &str) {
    if expected == actual {
        return;
    }
    let expected_chars: Vec<char> = expected.chars().collect();
    let actual_chars: Vec<char> = actual.chars().collect();
    let mut index = 0;
    while index < expected_chars.len()
        && index < actual_chars.len()
        && expected_chars[index] == actual_chars[index]
    {
        index += 1;
    }
    let start = index.saturating_sub(60);
    let end = (index + 120).min(expected_chars.len().max(actual_chars.len()));
    let slice = |characters: &[char]| -> String {
        characters[start.min(characters.len())..end.min(characters.len())]
            .iter()
            .collect()
    };
    panic!(
        "{context} differs at char {index} (expected {} chars, got {}):\n--- expected ---\n{}\n--- actual ---\n{}",
        expected_chars.len(),
        actual_chars.len(),
        slice(&expected_chars),
        slice(&actual_chars)
    );
}

#[test]
fn exports_match_typescript_byte_for_byte() {
    let preferences = default_settings().redaction;
    for case in fixture() {
        let markdown = build_markdown(&case.input, &preferences);
        assert_same_string(
            &case.outputs.markdown,
            &markdown,
            &format!("{} markdown", case.name),
        );

        let json = build_json(&case.input, &preferences);
        assert_same_string(&case.outputs.json, &json, &format!("{} json", case.name));

        let html = build_standalone_html(&case.input, &preferences);
        assert_same_string(&case.outputs.html, &html, &format!("{} html", case.name));
    }
}
