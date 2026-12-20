//! napi-rs adapter for the DevProof Rust core.
//!
//! Node-only: this cannot run in the browser. It exposes the server-side
//! pieces (share sanitization, request validation and SQLite persistence) so
//! the Next.js API routes can opt in behind `DEVPROOF_RUST_CORE=1`.

use devproof_core::{
    js, sanitize_share_request_at, validate_share_request, AnalysisResult, RedactionResult,
    ReportDraft, ReportStore, SecretScanResult, ShareRequest, SharedReportPayload, StoreError,
};
use napi_derive::napi;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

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

/// Validate a share request exactly like the Zod schema.
///
/// Returns `{ ok: true, data }` or `{ ok: false, issues }`; validation failure
/// is data, not a thrown error.
#[napi(js_name = "validateShareRequestJson")]
pub fn validate_share_request_json(input: String) -> napi::Result<String> {
    let value: Value = serde_json::from_str(&input)
        .map_err(|error| napi::Error::from_reason(format!("invalid JSON: {error}")))?;
    let outcome = match validate_share_request(&value) {
        Ok(request) => serde_json::json!({ "ok": true, "data": request }),
        Err(issues) => serde_json::json!({ "ok": false, "issues": issues }),
    };
    serde_json::to_string(&outcome)
        .map_err(|error| napi::Error::from_reason(format!("could not serialize: {error}")))
}

/// Sanitize a share request for storage.
///
/// Returns `{ payload, serverRedactions }`.
#[napi(js_name = "sanitizeShareRequestJson")]
pub fn sanitize_share_request_json(
    input: String,
    shared_at: Option<String>,
) -> napi::Result<String> {
    let request: ShareRequest = serde_json::from_str(&input)
        .map_err(|error| napi::Error::from_reason(format!("invalid share request: {error}")))?;
    let shared_at = shared_at.unwrap_or_else(js::now_iso8601);
    let result = sanitize_share_request_at(&request, &shared_at);
    serde_json::to_string(&serde_json::json!({
        "payload": result.payload,
        "serverRedactions": result.server_redactions,
    }))
    .map_err(|error| napi::Error::from_reason(format!("could not serialize: {error}")))
}

static STORES: LazyLock<Mutex<HashMap<String, ReportStore>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn with_store<T>(
    data_dir: &str,
    operation: impl FnOnce(&mut ReportStore) -> Result<T, StoreError>,
) -> napi::Result<T> {
    let mut stores = STORES
        .lock()
        .map_err(|_| napi::Error::from_reason("report store lock poisoned"))?;
    if !stores.contains_key(data_dir) {
        let store = ReportStore::open(data_dir)
            .map_err(|error| napi::Error::from_reason(error.to_string()))?;
        stores.insert(data_dir.to_string(), store);
    }
    let store = stores.get_mut(data_dir).expect("store was inserted");
    operation(store).map_err(|error| napi::Error::from_reason(error.to_string()))
}

/// Persist a sanitized report. Returns `{ createdAt, expiresAt }` in ms.
#[napi(js_name = "storeInsertReport")]
pub fn store_insert_report(
    data_dir: String,
    id: String,
    payload_json: String,
    delete_token: String,
    ttl_days: u32,
    max_reports: u32,
) -> napi::Result<String> {
    let payload: SharedReportPayload = serde_json::from_str(&payload_json)
        .map_err(|error| napi::Error::from_reason(format!("invalid payload: {error}")))?;
    let created = with_store(&data_dir, |store| {
        store.insert_report(&id, &payload, &delete_token, ttl_days, max_reports as usize)
    })?;
    serde_json::to_string(&serde_json::json!({
        "createdAt": created.created_at,
        "expiresAt": created.expires_at,
    }))
    .map_err(|error| napi::Error::from_reason(format!("could not serialize: {error}")))
}

/// Read a stored report as JSON, or null.
#[napi(js_name = "storeGetReport")]
pub fn store_get_report(data_dir: String, id: String) -> napi::Result<Option<String>> {
    let stored = with_store(&data_dir, |store| store.get_report(&id))?;
    let Some(stored) = stored else {
        return Ok(None);
    };
    let encoded = serde_json::to_string(&serde_json::json!({
        "payload": stored.payload,
        "createdAt": stored.created_at,
        "expiresAt": stored.expires_at,
        "views": stored.views,
    }))
    .map_err(|error| napi::Error::from_reason(format!("could not serialize: {error}")))?;
    Ok(Some(encoded))
}

/// Delete a stored report. Returns `deleted`, `not_found` or `forbidden`.
#[napi(js_name = "storeDeleteReport")]
pub fn store_delete_report(
    data_dir: String,
    id: String,
    delete_token: String,
) -> napi::Result<String> {
    let result = with_store(&data_dir, |store| store.delete_report(&id, &delete_token))?;
    Ok(match result {
        devproof_core::DeleteResult::Deleted => "deleted",
        devproof_core::DeleteResult::NotFound => "not_found",
        devproof_core::DeleteResult::Forbidden => "forbidden",
    }
    .to_string())
}

/// Number of stored reports.
#[napi(js_name = "storeCountReports")]
pub fn store_count_reports(data_dir: String) -> napi::Result<u32> {
    let count = with_store(&data_dir, |store| store.count_reports())?;
    Ok(count as u32)
}

/// Whether the SQLite store answers a trivial query.
#[napi(js_name = "storeCheckDatabase")]
pub fn store_check_database(data_dir: String) -> napi::Result<bool> {
    with_store(&data_dir, |store| Ok(store.check_database()))
}
