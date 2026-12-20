//! DevProof core.
//!
//! This crate mirrors the shared TypeScript contracts in `lib/types.ts` and,
//! over time, the pure analysis pipeline in `lib/`. It has no Node or browser
//! dependency so it can be reused by the napi-rs adapter, a WASM build, or a
//! CLI.
//!
//! Contract rule: JSON field names, enum values, optionality and array order
//! are part of DevProof's persisted and published report format. Changes to
//! them require a version bump and re-recorded fixtures.

pub mod analysis;
pub mod js;
pub mod json;
pub mod matcher;
pub mod types;

pub use analysis::{
    analyze_logs, analyze_logs_at, format_stack_trace, normalize_repeated_message,
    summarize_analysis, ANALYSIS_MAX_ERRORS, ANALYSIS_MAX_FRAMES, ANALYSIS_MAX_LINES,
    ANALYSIS_MAX_RELATED, ANALYSIS_MAX_REPEATED, ANALYSIS_MAX_WARNINGS,
};
pub use json::{from_json, to_json, to_json_pretty};
pub use matcher::Matcher;
pub use types::*;

/// Version of the shared JSON contracts mirrored by this crate.
pub const CONTRACT_VERSION: u8 = 1;
