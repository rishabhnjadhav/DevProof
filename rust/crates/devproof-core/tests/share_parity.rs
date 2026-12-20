//! Differential test for server-side share sanitization.
//!
//! `rust/fixtures/share-corpus.json` is recorded from
//! `lib/server/share.ts` by `scripts/share-fixtures.test.ts`.

mod support;

use devproof_core::{sanitize_share_request_at, ShareRequest, SharedReportPayload};
use serde::Deserialize;
use std::fs;
use std::path::Path;
use support::assert_json_eq;

const FIXED_NOW: &str = "2026-01-01T00:00:00.000Z";

#[derive(Deserialize)]
struct ShareCase {
    name: String,
    input: ShareRequest,
    expected: Expected,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Expected {
    payload: SharedReportPayload,
    server_redactions: usize,
}

#[test]
fn share_sanitization_matches_typescript() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/share-corpus.json");
    let text = fs::read_to_string(&path)
        .unwrap_or_else(|error| panic!("could not read {}: {error}", path.display()));
    let cases: Vec<ShareCase> = serde_json::from_str(&text).expect("share corpus is valid JSON");

    for case in cases {
        let actual = sanitize_share_request_at(&case.input, FIXED_NOW);
        assert_eq!(
            actual.server_redactions, case.expected.server_redactions,
            "share case `{}` server redactions",
            case.name
        );
        assert_json_eq(
            &serde_json::to_value(&case.expected.payload).unwrap(),
            &serde_json::to_value(&actual.payload).unwrap(),
            &format!("share case `{}`", case.name),
        );

        if case.name == "report-fields-contain-secrets" {
            let stored = serde_json::to_string(&actual.payload).unwrap();
            for secret in ["hunter2", "AKIAIOSFODNN7EXAMPLE", "abcdefghijklmnop"] {
                assert!(
                    !stored.contains(secret),
                    "stored payload leaked {secret:?} in case `{}`",
                    case.name
                );
            }
        }
    }
}
