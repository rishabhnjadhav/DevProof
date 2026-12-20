//! Report generation, ported from `lib/report.ts`.
//!
//! Category inference, title and summary suggestions, readiness checks and
//! draft creation follow the TypeScript implementation exactly. String
//! operations that depend on JavaScript semantics use [`crate::js`].

use crate::analysis::normalize_repeated_message;
use crate::js;
use crate::types::{
    AnalysisResult, BugCategory, EnvironmentDetails, ErrorFinding, LogSection, RedactionSummary,
    ReportDraft, ReportSource,
};
use serde::{Deserialize, Serialize};

/// Category plus the keywords that justified it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CategoryEvidence {
    pub category: BugCategory,
    pub keywords: Vec<String>,
}

/// One readiness checklist item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadinessItem {
    pub key: String,
    pub label: String,
    pub complete: bool,
    pub required: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

fn category_keywords() -> &'static [(BugCategory, &'static [&'static str])] {
    use BugCategory::*;
    &[
        (
            Runtime,
            &[
                "uncaught",
                "unhandled",
                "typeerror",
                "referenceerror",
                "rangeerror",
                "syntaxerror",
                "nullpointerexception",
                "segmentation fault",
                "panic:",
                "stack trace",
                "exception",
                "crashed",
            ],
        ),
        (
            Build,
            &[
                "build failed",
                "build error",
                "compilation",
                "compiled with",
                "webpack",
                "vite",
                "esbuild",
                "rollup",
                "tsc",
                "tsc error",
                "bundling",
                "transpile",
                "syntax error",
            ],
        ),
        (
            Dependency,
            &[
                "npm err",
                "eresolve",
                "cannot find module",
                "module not found",
                "peer dependency",
                "package.json",
                "yarn",
                "pnpm",
                "lockfile",
                "unmet dependency",
                "no matching version",
            ],
        ),
        (
            Database,
            &[
                "postgres",
                "postgresql",
                "mysql",
                "mongodb",
                "prisma",
                "sequelize",
                "typeorm",
                "deadlock",
                "duplicate key",
                "constraint",
                "migration",
                "database",
                "sqlstate",
                "connection pool",
                "relation does not exist",
            ],
        ),
        (
            Network,
            &[
                "econnrefused",
                "etimedout",
                "enotfound",
                "econnreset",
                "socket",
                "fetch failed",
                "network error",
                "dns",
                "502",
                "503",
                "504",
                "bad gateway",
                "service unavailable",
                "gateway timeout",
                "cors",
                "tls",
                "certificate",
            ],
        ),
        (
            Authentication,
            &[
                "401",
                "403",
                "unauthorized",
                "forbidden",
                "jwt",
                "oauth",
                "login failed",
                "token expired",
                "invalid token",
                "permission denied",
                "access denied",
                "authentication",
                "authorization",
            ],
        ),
        (
            Configuration,
            &[
                "environment variable",
                "env var",
                "missing config",
                "not configured",
                "configuration",
                "process.env",
                "invalid config",
                "required option",
                "missing required",
            ],
        ),
        (
            Testing,
            &[
                "assertionerror",
                "assertion failed",
                "expect(",
                "test failed",
                "failing test",
                "jest",
                "vitest",
                "mocha",
                "pytest",
                "cypress",
                "playwright",
                "spec failed",
            ],
        ),
        (
            Performance,
            &[
                "timeout",
                "timed out",
                "out of memory",
                "heap",
                "oom",
                "memory limit",
                "slow query",
                "latency",
                "took too long",
                "max listeners",
                "resource exhausted",
            ],
        ),
    ]
}

/// Selects the most informative error for category inference, titles and
/// summaries. Prefers errors with both a stack trace and an exception type.
fn find_best_primary_error(analysis: &AnalysisResult) -> Option<&ErrorFinding> {
    let has_stack = |error: &ErrorFinding| {
        error
            .stack
            .as_deref()
            .is_some_and(|stack| !stack.is_empty())
    };
    let has_exception = |error: &ErrorFinding| {
        error
            .exception_type
            .as_deref()
            .is_some_and(|value| !value.is_empty())
    };
    analysis
        .errors
        .iter()
        .find(|error| has_stack(error) && has_exception(error))
        .or_else(|| analysis.errors.iter().find(|error| has_exception(error)))
        .or_else(|| analysis.errors.first())
}

fn score_corpus(corpus: &str) -> Vec<(BugCategory, usize, Vec<String>)> {
    let mut scores = Vec::new();
    for (category, keywords) in category_keywords() {
        let matched: Vec<String> = keywords
            .iter()
            .filter(|keyword| corpus.contains(**keyword))
            .map(|keyword| (*keyword).to_string())
            .collect();
        if matched.is_empty() {
            continue;
        }
        let weighted: usize = matched
            .iter()
            .map(|keyword| if keyword.contains(' ') { 2 } else { 1 })
            .sum();
        scores.push((*category, weighted, matched));
    }
    scores
}

/// `inferCategory` from `lib/report.ts`.
pub fn infer_category(analysis: &AnalysisResult) -> CategoryEvidence {
    if analysis.errors.is_empty() {
        return CategoryEvidence {
            category: BugCategory::Unknown,
            keywords: Vec::new(),
        };
    }

    let best_primary = find_best_primary_error(analysis);
    let primary_frame_lines = best_primary
        .and_then(|error| error.stack.as_deref())
        .unwrap_or("")
        .split('\n')
        .map(|line| line.trim_end_matches('\r'))
        .filter(|line| {
            let trimmed = js::trim(line);
            !trimmed.is_empty() && js::trim_start(trimmed).starts_with("at ")
        })
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();

    let primary_corpus = [
        best_primary
            .and_then(|error| error.exception_type.clone())
            .unwrap_or_default(),
        best_primary
            .map(|error| error.message.clone())
            .unwrap_or_default(),
        best_primary
            .map(|error| error.raw.clone())
            .unwrap_or_default(),
        primary_frame_lines,
    ]
    .join("\n")
    .to_lowercase();

    let secondary_corpus = {
        let mut parts: Vec<String> = Vec::new();
        for error in &analysis.errors {
            if best_primary.is_some_and(|primary| primary.id == error.id) {
                continue;
            }
            parts.push(format!(
                "{} {}",
                error.exception_type.clone().unwrap_or_default(),
                error.raw
            ));
        }
        for warning in &analysis.warnings {
            parts.push(warning.raw.clone());
        }
        let corpus = parts.join("\n").to_lowercase();
        js::slice_utf16_lossy(&corpus, 0, 60_000)
    };

    let primary_scores = score_corpus(&primary_corpus);
    // JavaScript's stable sort keeps the first maximum; fold explicitly.
    let first_max = |scores: &[(BugCategory, usize, Vec<String>)]| {
        let mut best: Option<&(BugCategory, usize, Vec<String>)> = None;
        for entry in scores {
            if best.is_none_or(|current| entry.1 > current.1) {
                best = Some(entry);
            }
        }
        best.map(|entry| CategoryEvidence {
            category: entry.0,
            keywords: entry.2.iter().take(4).cloned().collect(),
        })
    };
    if let Some(evidence) = first_max(&primary_scores) {
        return evidence;
    }

    let secondary_scores = score_corpus(&secondary_corpus);
    if let Some(evidence) = first_max(&secondary_scores) {
        return evidence;
    }

    if let Some(exception_type) = best_primary
        .and_then(|error| error.exception_type.clone())
        .filter(|value| !value.is_empty())
    {
        return CategoryEvidence {
            category: BugCategory::Runtime,
            keywords: vec![exception_type],
        };
    }
    CategoryEvidence {
        category: BugCategory::Unknown,
        keywords: Vec::new(),
    }
}

/// `suggestTitle` from `lib/report.ts`.
pub fn suggest_title(analysis: &AnalysisResult) -> String {
    let Some(primary) = find_best_primary_error(analysis) else {
        let count = analysis.sections.len();
        return if count == 1 {
            "Bug report from 1 log section".to_string()
        } else {
            format!("Bug report from {count} log sections")
        };
    };
    let first_line = js::first_line(&primary.message);
    let without_separator = match first_line.chars().next() {
        Some(separator) if matches!(separator, '-' | '–' | '—' | ':' | '|') => {
            &first_line[separator.len_utf8()..]
        }
        _ => first_line,
    };
    let message = js::trim(js::trim_start(without_separator));
    let exception_type = primary
        .exception_type
        .as_deref()
        .filter(|value| !value.is_empty());
    if let (Some(exception_type), false) = (exception_type, message.is_empty()) {
        return js::truncate(&format!("{exception_type}: {message}"), 180);
    }
    if !message.is_empty() {
        return js::truncate(message, 180);
    }
    if let Some(exception_type) = exception_type {
        return exception_type.to_string();
    }
    format!("Error in {} at line {}", primary.section_name, primary.line)
}

/// `buildSummary` from `lib/report.ts`.
pub fn build_summary(analysis: &AnalysisResult, redaction: Option<&RedactionSummary>) -> String {
    let mut parts: Vec<String> = Vec::new();
    let error_count = analysis.errors.len();
    let warning_count = analysis.warnings.len();
    let section_count = analysis.sections.len();

    if error_count == 0 {
        parts.push(format!(
            "No error-level lines were detected across {section_count} log section{} ({} lines). The report needs manual completion.",
            if section_count == 1 { "" } else { "s" },
            analysis.total_lines
        ));
    } else {
        parts.push(format!(
            "{error_count} error{} and {warning_count} warning{} were detected across {section_count} log section{} ({} lines).",
            if error_count == 1 { "" } else { "s" },
            if warning_count == 1 { "" } else { "s" },
            if section_count == 1 { "" } else { "s" },
            analysis.total_lines
        ));
        if let Some(primary) = find_best_primary_error(analysis) {
            parts.push(format!(
                "The primary error is “{}” in “{}” at line {}.",
                js::truncate(js::first_line(&primary.message), 160),
                primary.section_name,
                primary.line
            ));
            let key = format!(
                "{}::{}",
                primary.exception_type.as_deref().unwrap_or("error"),
                normalize_repeated_message(&primary.message)
            );
            if let Some(repeated) = analysis.repeated.iter().find(|group| group.key == key) {
                if repeated.count > 1 {
                    parts.push(format!(
                        "The same normalized error appears {} times in the supplied logs.",
                        repeated.count
                    ));
                }
            }
        }
        if !analysis.frames.is_empty() {
            let first_file = analysis
                .files
                .iter()
                .find(|file| file.source == crate::types::FileReferenceSource::StackFrame);
            parts.push(format!(
                "{} stack frame{} were recognized{}.",
                analysis.frames.len(),
                if analysis.frames.len() == 1 { "" } else { "s" },
                first_file
                    .map(|file| format!(
                        "; the first file reference is {}{}",
                        file.path,
                        file.line.map(|line| format!(":{line}")).unwrap_or_default()
                    ))
                    .unwrap_or_default()
            ));
        }
    }

    if let Some(redaction) = redaction {
        if redaction.detected > 0 {
            parts.push(format!(
                "{} of {} detected sensitive value{} {} redacted in this report.",
                redaction.redacted,
                redaction.detected,
                if redaction.detected == 1 { "" } else { "s" },
                if redaction.redacted == 1 { "is" } else { "are" }
            ));
            if redaction.kept > 0 {
                parts.push(format!(
                    "{} detection{} kept as false positives.",
                    redaction.kept,
                    if redaction.kept == 1 {
                        " was"
                    } else {
                        "s were"
                    }
                ));
            }
        }
    }

    parts.join("\n\n")
}

fn empty_environment() -> EnvironmentDetails {
    EnvironmentDetails {
        os: String::new(),
        runtime: String::new(),
        browser: String::new(),
        app_version: String::new(),
        deployment: String::new(),
        dependencies: String::new(),
    }
}

/// `createReportDraft` with an explicit timestamp (for deterministic tests).
pub fn create_report_draft_at(
    analysis: &AnalysisResult,
    sections: &[LogSection],
    redaction: Option<&RedactionSummary>,
    now: &str,
) -> ReportDraft {
    let primary = find_best_primary_error(analysis);
    let category = infer_category(analysis);
    ReportDraft {
        version: 1,
        title: suggest_title(analysis),
        summary: build_summary(analysis, redaction),
        category: category.category,
        error_message: primary
            .map(|error| error.message.clone())
            .unwrap_or_default(),
        stack_trace: analysis.stack_trace.clone().unwrap_or_default(),
        reproduction_steps: Vec::new(),
        expected_behavior: String::new(),
        actual_behavior: String::new(),
        environment: empty_environment(),
        notes: String::new(),
        include_logs: true,
        included_section_ids: sections.iter().map(|section| section.id.clone()).collect(),
        created_at: now.to_string(),
        updated_at: now.to_string(),
        source: ReportSource {
            section_names: sections
                .iter()
                .map(|section| section.name.clone())
                .collect(),
            analyzed_at: analysis.analyzed_at.clone(),
            error_count: analysis.errors.len(),
            warning_count: analysis.warnings.len(),
        },
    }
}

/// `createReportDraft` from `lib/report.ts`.
pub fn create_report_draft(
    analysis: &AnalysisResult,
    sections: &[LogSection],
    redaction: Option<&RedactionSummary>,
) -> ReportDraft {
    create_report_draft_at(analysis, sections, redaction, &js::now_iso8601())
}

/// `getReportReadiness` from `lib/report.ts`.
pub fn get_report_readiness(report: &ReportDraft, log_count: usize) -> Vec<ReadinessItem> {
    let environment_filled = [
        &report.environment.os,
        &report.environment.runtime,
        &report.environment.browser,
        &report.environment.app_version,
        &report.environment.deployment,
        &report.environment.dependencies,
    ]
    .iter()
    .any(|value| !js::trim(value).is_empty());
    let steps = report
        .reproduction_steps
        .iter()
        .filter(|step| !js::trim(step).is_empty())
        .count();

    let item =
        |key: &str, label: &str, complete: bool, required: bool, detail: &str| ReadinessItem {
            key: key.to_string(),
            label: label.to_string(),
            complete,
            required,
            detail: Some(detail.to_string()),
        };

    vec![
        item(
            "title",
            "Bug title",
            !js::trim(&report.title).is_empty(),
            true,
            "A short, specific description of the failure.",
        ),
        item(
            "summary",
            "Summary",
            !js::trim(&report.summary).is_empty(),
            true,
            "A factual overview generated from the supplied logs.",
        ),
        item(
            "steps",
            "Reproduction steps",
            steps > 0,
            true,
            "At least one step describing how to trigger the issue.",
        ),
        item(
            "expected",
            "Expected behavior",
            !js::trim(&report.expected_behavior).is_empty(),
            true,
            "What should have happened.",
        ),
        item(
            "actual",
            "Actual behavior",
            !js::trim(&report.actual_behavior).is_empty(),
            true,
            "What happened instead.",
        ),
        item(
            "errorMessage",
            "Error message",
            !js::trim(&report.error_message).is_empty(),
            false,
            "Filled automatically when an error line is detected.",
        ),
        item(
            "stackTrace",
            "Stack trace",
            !js::trim(&report.stack_trace).is_empty(),
            false,
            "Filled automatically when recognizable stack frames are detected.",
        ),
        item(
            "environment",
            "Environment",
            environment_filled,
            false,
            "OS, runtime, app version, or deployment details supplied by you.",
        ),
        item(
            "logs",
            "Redacted logs",
            report.include_logs && log_count > 0,
            false,
            "Log sections included in the export and any published report.",
        ),
        item(
            "notes",
            "Additional notes",
            !js::trim(&report.notes).is_empty(),
            false,
            "Anything else a maintainer should know.",
        ),
    ]
}

/// `countMissingRequired` from `lib/report.ts`.
pub fn count_missing_required(items: &[ReadinessItem]) -> usize {
    items
        .iter()
        .filter(|item| item.required && !item.complete)
        .count()
}

/// `missingEnvironmentFields` from `lib/report.ts`.
pub fn missing_environment_fields(report: &ReportDraft) -> Vec<String> {
    let environment = &report.environment;
    [
        (environment.os.as_str(), "Operating system"),
        (environment.runtime.as_str(), "Runtime / language version"),
        (environment.browser.as_str(), "Browser"),
        (environment.app_version.as_str(), "App version / commit"),
        (environment.deployment.as_str(), "Deployment target"),
        (environment.dependencies.as_str(), "Relevant dependencies"),
    ]
    .iter()
    .filter(|(value, _)| js::trim(value).is_empty())
    .map(|(_, label)| (*label).to_string())
    .collect()
}

/// `environmentSummary` from `lib/report.ts`.
pub fn environment_summary(report: &ReportDraft) -> String {
    let environment = &report.environment;
    let entries = [
        ("os", environment.os.as_str()),
        ("runtime", environment.runtime.as_str()),
        ("browser", environment.browser.as_str()),
        ("appVersion", environment.app_version.as_str()),
        ("deployment", environment.deployment.as_str()),
        ("dependencies", environment.dependencies.as_str()),
    ];
    let filled: Vec<String> = entries
        .iter()
        .filter(|(_, value)| !js::trim(value).is_empty())
        .map(|(key, value)| format!("{key}: {}", js::trim(value)))
        .collect();
    if filled.is_empty() {
        "Not provided".to_string()
    } else {
        filled.join(" · ")
    }
}

/// `categoryEvidenceLabel` from `lib/report.ts`.
pub fn category_evidence_label(analysis: &AnalysisResult) -> String {
    let evidence = infer_category(analysis);
    if evidence.keywords.is_empty() {
        "No category keywords detected".to_string()
    } else {
        format!("Suggested from: {}", evidence.keywords.join(", "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::analyze_logs_at;
    use crate::types::{LogSection, LogSource};

    fn section(id: &str, content: &str) -> LogSection {
        LogSection {
            id: id.to_string(),
            name: "app.log".to_string(),
            source: LogSource::Paste,
            content: content.to_string(),
            created_at: "2026-11-24T09:42:30.000Z".to_string(),
            file_name: None,
            bytes: content.len(),
        }
    }

    #[test]
    fn infers_runtime_from_primary_type_error_not_downstream_auth() {
        let content = "2026-11-24T09:41:15.441Z ERROR [api] POST /v1/orders failed\nTypeError: Cannot read properties of undefined (reading 'total')\n    at calculateTotal (src/orders/pricing.ts:84:19)\n2026-11-24T09:41:15.901Z ERROR [auth] token refresh failed: 401 Unauthorized";
        let analysis = analyze_logs_at(&[section("sec-1", content)], "2026-01-01T00:00:00.000Z");
        assert_eq!(infer_category(&analysis).category, BugCategory::Runtime);
    }

    #[test]
    fn infers_authentication_when_primary_error_is_401() {
        let content = "2026-11-24T09:41:15.901Z ERROR [auth] token refresh failed: 401 Unauthorized\n2026-11-24T09:41:16.010Z ERROR [api] POST /v1/orders failed";
        let analysis = analyze_logs_at(&[section("sec-2", content)], "2026-01-01T00:00:00.000Z");
        assert_eq!(
            infer_category(&analysis).category,
            BugCategory::Authentication
        );
    }

    #[test]
    fn returns_unknown_without_errors() {
        let analysis = analyze_logs_at(
            &[section(
                "sec-3",
                "2026-11-24T09:41:12.884Z INFO  [api] starting",
            )],
            "2026-01-01T00:00:00.000Z",
        );
        assert_eq!(infer_category(&analysis).category, BugCategory::Unknown);
    }

    #[test]
    fn creates_a_draft_with_defaults() {
        let sections = vec![section("s", "ERROR boom")];
        let analysis = analyze_logs_at(&sections, "2026-01-01T00:00:00.000Z");
        let draft = create_report_draft_at(&analysis, &sections, None, "2026-01-01T00:00:00.000Z");
        assert_eq!(draft.version, 1);
        assert!(draft.include_logs);
        assert_eq!(draft.included_section_ids, vec!["s"]);
        assert_eq!(draft.created_at, draft.updated_at);
        assert_eq!(draft.source.error_count, analysis.errors.len());
    }

    #[test]
    fn readiness_requires_core_fields() {
        let sections = vec![section("s", "ERROR boom")];
        let analysis = analyze_logs_at(&sections, "2026-01-01T00:00:00.000Z");
        let draft = create_report_draft_at(&analysis, &sections, None, "2026-01-01T00:00:00.000Z");
        let items = get_report_readiness(&draft, 1);
        assert!(count_missing_required(&items) >= 1);
        assert_eq!(missing_environment_fields(&draft).len(), 6);
        assert_eq!(environment_summary(&draft), "Not provided");
    }
}
