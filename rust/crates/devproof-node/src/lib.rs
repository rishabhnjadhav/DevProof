//! napi-rs adapter for the DevProof Rust core.
//!
//! Node-only: this cannot run in the browser. It exists to prove the native
//! integration path for server-side work (share sanitization, exports, CLI)
//! without changing the browser's local-first analysis pipeline.
#![deny(clippy::all)]

use devproof_core::{
    AnalysisResult, RedactionResult, ReportDraft, SecretScanResult, SharedReportPayload,
};
use napi_derive::napi;
use serde::{de::DeserializeOwned, Serialize};

fn roundtrip<T>(input: &str) -> napi::Result<String>
where
    T: DeserializeOwned + Serialize,
{
    let typed: T = devproof_core::from_json(input)
        .map_err(|error| napi::Error::from_reason(format!("invalid JSON: {error}")))?;
    devproof_core::to_json(&typed)
        .map_err(|error| napi::Error::from_reason(format!("could not serialize: {error}")))
}

/// Version of the native adapter crate.
#[napi(js_name = "coreVersion")]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Version of the shared JSON contracts.
#[napi(js_name = "contractVersion")]
pub fn contract_version() -> u32 {
    u32::from(devproof_core::CONTRACT_VERSION)
}

/// Validate and re-serialize an `AnalysisResult`.
#[napi(js_name = "roundtripAnalysisJson")]
pub fn roundtrip_analysis_json(input: String) -> napi::Result<String> {
    roundtrip::<AnalysisResult>(&input)
}

/// Validate and re-serialize a `SecretScanResult`.
#[napi(js_name = "roundtripSecretScanJson")]
pub fn roundtrip_secret_scan_json(input: String) -> napi::Result<String> {
    roundtrip::<SecretScanResult>(&input)
}

/// Validate and re-serialize a `RedactionResult`.
#[napi(js_name = "roundtripRedactionJson")]
pub fn roundtrip_redaction_json(input: String) -> napi::Result<String> {
    roundtrip::<RedactionResult>(&input)
}

/// Validate and re-serialize a `ReportDraft`.
#[napi(js_name = "roundtripReportJson")]
pub fn roundtrip_report_json(input: String) -> napi::Result<String> {
    roundtrip::<ReportDraft>(&input)
}

/// Validate and re-serialize a `SharedReportPayload`.
#[napi(js_name = "roundtripSharedReportJson")]
pub fn roundtrip_shared_report_json(input: String) -> napi::Result<String> {
    roundtrip::<SharedReportPayload>(&input)
}
