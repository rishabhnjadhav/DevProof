//! Differential test for report generation.
//!
//! Inputs come from the recorded analysis corpus; expected outputs come from
//! `rust/fixtures/report-corpus.json`, recorded by `scripts/report-fixtures.test.ts`.

mod support;

use devproof_core::{
    build_summary, category_evidence_label, count_missing_required, create_report_draft_at,
    environment_summary, get_report_readiness, infer_category, missing_environment_fields,
    suggest_title, AnalysisResult, LogSection, RedactionSummary, ReportDraft,
};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::Path;
use support::assert_json_eq;

const FIXED_NOW: &str = "2026-01-01T00:00:00.000Z";

#[derive(Deserialize)]
struct AnalysisCase {
    name: String,
    sections: Vec<LogSection>,
    result: AnalysisResult,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReportCase {
    name: String,
    category: Value,
    title: String,
    summary: String,
    summary_with_redaction: String,
    category_evidence_label: String,
    draft: ReportDraft,
    readiness: Value,
    missing_required: usize,
    missing_environment_fields: Vec<String>,
    environment_summary: String,
    edited_readiness: Value,
    edited_missing_required: usize,
    edited_environment_summary: String,
    edited_missing_environment_fields: Vec<String>,
}

fn read<T: for<'de> Deserialize<'de>>(name: &str) -> T {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(name);
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
    serde_json::from_str(&text).expect("fixture must be valid JSON")
}

fn redaction() -> RedactionSummary {
    RedactionSummary {
        detected: 3,
        redacted: 2,
        kept: 1,
        by_category: [("token".to_string(), 2)].into_iter().collect(),
        placeholders: vec![devproof_core::PlaceholderCount {
            placeholder: "[REDACTED:JWT]".to_string(),
            count: 2,
        }],
        report_fields: None,
    }
}

fn edited(draft: &ReportDraft) -> ReportDraft {
    let mut edited = draft.clone();
    edited.title = String::new();
    edited.summary = String::new();
    edited.error_message = String::new();
    edited.stack_trace = String::new();
    edited.reproduction_steps = vec![
        "step one".to_string(),
        "  ".to_string(),
        "step two".to_string(),
    ];
    edited.expected_behavior = "it should work".to_string();
    edited.actual_behavior = String::new();
    edited.environment.os = " Linux ".to_string();
    edited.environment.runtime = "Node 26".to_string();
    edited.notes = "note".to_string();
    edited.include_logs = false;
    edited
}

#[test]
fn report_outputs_match_typescript() {
    let analysis_cases: Vec<AnalysisCase> = read("analysis-corpus.json");
    let report_cases: Vec<ReportCase> = read("report-corpus.json");
    let by_name: HashMap<&str, &ReportCase> = report_cases
        .iter()
        .map(|case| (case.name.as_str(), case))
        .collect();

    for entry in &analysis_cases {
        let expected = by_name
            .get(entry.name.as_str())
            .unwrap_or_else(|| panic!("missing report case {}", entry.name));
        let context = |field: &str| format!("report case `{}` field `{field}`", entry.name);
        let redaction = redaction();

        assert_json_eq(
            &expected.category,
            &serde_json::to_value(infer_category(&entry.result)).unwrap(),
            &context("category"),
        );
        assert_eq!(
            expected.title,
            suggest_title(&entry.result),
            "{}",
            context("title")
        );
        assert_eq!(
            expected.summary,
            build_summary(&entry.result, None),
            "{}",
            context("summary")
        );
        assert_eq!(
            expected.summary_with_redaction,
            build_summary(&entry.result, Some(&redaction)),
            "{}",
            context("summaryWithRedaction")
        );
        assert_eq!(
            expected.category_evidence_label,
            category_evidence_label(&entry.result),
            "{}",
            context("categoryEvidenceLabel")
        );

        let draft =
            create_report_draft_at(&entry.result, &entry.sections, Some(&redaction), FIXED_NOW);
        assert_json_eq(
            &serde_json::to_value(&expected.draft).unwrap(),
            &serde_json::to_value(&draft).unwrap(),
            &context("draft"),
        );

        let readiness = get_report_readiness(&draft, 1);
        assert_json_eq(
            &expected.readiness,
            &serde_json::to_value(&readiness).unwrap(),
            &context("readiness"),
        );
        assert_eq!(
            expected.missing_required,
            count_missing_required(&readiness),
            "{}",
            context("missingRequired")
        );
        assert_eq!(
            expected.missing_environment_fields,
            missing_environment_fields(&draft),
            "{}",
            context("missingEnvironmentFields")
        );
        assert_eq!(
            expected.environment_summary,
            environment_summary(&draft),
            "{}",
            context("environmentSummary")
        );

        let edited = edited(&draft);
        let edited_readiness = get_report_readiness(&edited, 0);
        assert_json_eq(
            &expected.edited_readiness,
            &serde_json::to_value(&edited_readiness).unwrap(),
            &context("editedReadiness"),
        );
        assert_eq!(
            expected.edited_missing_required,
            count_missing_required(&edited_readiness),
            "{}",
            context("editedMissingRequired")
        );
        assert_eq!(
            expected.edited_environment_summary,
            environment_summary(&edited),
            "{}",
            context("editedEnvironmentSummary")
        );
        assert_eq!(
            expected.edited_missing_environment_fields,
            missing_environment_fields(&edited),
            "{}",
            context("editedMissingEnvironmentFields")
        );
    }
}
