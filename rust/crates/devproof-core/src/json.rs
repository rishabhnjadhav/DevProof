//! JSON helpers for the shared contracts.
//!
//! JSON is DevProof's interchange format: browser drafts, shared report
//! payloads and exports. Keeping the helpers here means the Rust side uses the
//! same serde configuration for every format.

use serde::{de::DeserializeOwned, Serialize};

/// Serialize a contract value to compact JSON.
pub fn to_json<T: Serialize>(value: &T) -> Result<String, serde_json::Error> {
    serde_json::to_string(value)
}

/// Serialize a contract value to pretty JSON (two-space indentation, matching
/// the TypeScript exports).
pub fn to_json_pretty<T: Serialize>(value: &T) -> Result<String, serde_json::Error> {
    serde_json::to_string_pretty(value)
}

/// Deserialize a contract value from JSON.
pub fn from_json<T: DeserializeOwned>(input: &str) -> Result<T, serde_json::Error> {
    serde_json::from_str(input)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{LevelCounts, LogLevel};

    #[test]
    fn round_trips_level_counts() {
        let mut counts = LevelCounts::default();
        counts.increment(LogLevel::Error);
        let encoded = to_json(&counts).unwrap();
        let decoded: LevelCounts = from_json(&encoded).unwrap();
        assert_eq!(counts, decoded);
    }

    #[test]
    fn rejects_invalid_json() {
        assert!(from_json::<LevelCounts>("{not json").is_err());
    }
}
