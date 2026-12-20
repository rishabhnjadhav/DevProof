//! JavaScript string semantics used by the TypeScript analysis pipeline.
//!
//! JavaScript strings are sequences of UTF-16 code units. DevProof's contracts
//! include lengths, hashes, columns and truncation that are defined in those
//! units, so the Rust port must not silently use bytes or scalar values.
//!
//! Known limitation: JavaScript can slice a surrogate pair and produce a lone
//! surrogate. Rust strings must stay valid UTF-8, so [`slice_utf16_lossy`]
//! replaces a lone surrogate with U+FFFD. This only differs for text that
//! contains non-BMP characters exactly at a truncation boundary.

use icu_collator::options::CollatorOptions;
use icu_collator::{CollatorBorrowed, CollatorPreferences};
use std::cmp::Ordering;
use std::sync::LazyLock;
use std::time::{SystemTime, UNIX_EPOCH};

/// Length in UTF-16 code units, matching JavaScript's `String.length`.
pub fn utf16_len(value: &str) -> usize {
    value.encode_utf16().count()
}

/// JavaScript's definition of whitespace for `trim` (Unicode White_Space plus
/// the BOM, which Rust's `char::is_whitespace` does not include).
pub fn is_whitespace(character: char) -> bool {
    character.is_whitespace() || character == '\u{feff}'
}

/// `String.prototype.trim`.
pub fn trim(value: &str) -> &str {
    value.trim_matches(is_whitespace)
}

/// `String.prototype.trimStart`.
pub fn trim_start(value: &str) -> &str {
    value.trim_start_matches(is_whitespace)
}

/// `String.prototype.trimEnd`.
pub fn trim_end(value: &str) -> &str {
    value.trim_end_matches(is_whitespace)
}

/// Whether a string contains a character matched by JavaScript's `\s`.
pub fn contains_whitespace(value: &str) -> bool {
    value.chars().any(is_whitespace)
}

/// `content.split(/\r?\n/)`, including the trailing empty entry for a trailing
/// newline. An empty input yields no lines, matching the analysis guard
/// `content.length ? content.split(...) : []`.
pub fn split_lines(content: &str) -> Vec<&str> {
    if content.is_empty() {
        return Vec::new();
    }
    let parts: Vec<&str> = content.split('\n').collect();
    let last = parts.len().saturating_sub(1);
    parts
        .into_iter()
        .enumerate()
        .map(|(index, line)| {
            // Only a line terminated by `\n` can have its `\r` consumed.
            if index < last {
                line.strip_suffix('\r').unwrap_or(line)
            } else {
                line
            }
        })
        .collect()
}

/// First line (split on `\r?\n`), trimmed.
pub fn first_line(value: &str) -> &str {
    match value.find('\n') {
        Some(index) => {
            let end = if index > 0 && value.as_bytes()[index - 1] == b'\r' {
                index - 1
            } else {
                index
            };
            trim(&value[..end])
        }
        None => trim(value),
    }
}

/// Slice by UTF-16 code units. Valid boundaries behave exactly like
/// `String.prototype.slice`; a boundary inside a surrogate pair becomes the
/// replacement character.
pub fn slice_utf16_lossy(value: &str, start: usize, end: usize) -> String {
    let units: Vec<u16> = value.encode_utf16().collect();
    let start = start.min(units.len());
    let end = end.min(units.len()).max(start);
    String::from_utf16_lossy(&units[start..end])
}

/// `truncate` from `lib/utils.ts`.
pub fn truncate(value: &str, max: usize) -> String {
    if utf16_len(value) <= max {
        return value.to_string();
    }
    let head = slice_utf16_lossy(value, 0, max.saturating_sub(1));
    format!("{}…", trim_end(&head))
}

/// FNV-1a over UTF-16 code units, matching `hashString` in `lib/utils.ts`.
pub fn hash_string(value: &str) -> String {
    let mut hash: u32 = 0x811c_9dc5;
    for unit in value.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(0x0100_0193);
    }
    format!("{hash:08x}")
}

/// `signatureForSections` from `lib/utils.ts`.
pub fn signature_for_sections(sections: &[crate::types::LogSection]) -> String {
    sections
        .iter()
        .map(|section| {
            format!(
                "{}:{}:{}",
                section.id,
                utf16_len(&section.content),
                hash_string(&section.content)
            )
        })
        .collect::<Vec<_>>()
        .join("|")
}

/// ECMAScript UTF-16 index of `needle`, or `None`.
pub fn utf16_index_of(haystack: &str, needle: &str) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    let mut units = 0;
    for (byte_index, character) in haystack.char_indices() {
        if haystack[byte_index..].starts_with(needle) {
            return Some(units);
        }
        units += character.len_utf16();
    }
    None
}

/// Byte index for a UTF-16 offset, if the offset is on a character boundary.
pub fn byte_index_at_utf16(value: &str, target: usize) -> Option<usize> {
    let mut units = 0;
    for (byte_index, character) in value.char_indices() {
        if units == target {
            return Some(byte_index);
        }
        units += character.len_utf16();
        if units > target {
            return None;
        }
    }
    (units == target).then_some(value.len())
}

/// `Intl.Collator` ordering used by `localeCompare`.
///
/// Node's `localeCompare` depends on the host's default locale and ICU
/// version. DevProof's Rust core uses ICU4X root collation with CLDR defaults,
/// which matches Node for the recorded corpus (en-US/en-IN). This is the only
/// environment-dependent part of the analysis contract.
static COLLATOR: LazyLock<CollatorBorrowed<'static>> = LazyLock::new(|| {
    CollatorBorrowed::try_new(CollatorPreferences::default(), CollatorOptions::default())
        .expect("compiled-in collation data is always available")
});

/// `a.localeCompare(b)`.
pub fn locale_compare(a: &str, b: &str) -> Ordering {
    COLLATOR.compare(a, b)
}

/// `number.toLocaleString("en-US")` for non-negative integers.
pub fn to_locale_string(value: usize) -> String {
    let digits = value.to_string();
    let mut output = String::with_capacity(digits.len() + digits.len() / 3);
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            output.push(',');
        }
        output.push(digit);
    }
    output
}

/// `new Date().toISOString()` in UTC, without a date library.
pub fn now_iso8601() -> String {
    let duration = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let seconds = duration.as_secs() as i64;
    let millis = duration.subsec_millis();
    let days = seconds.div_euclid(86_400);
    let seconds_of_day = seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

/// Howard Hinnant's civil-from-days algorithm.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    };
    let year = if month <= 2 { year + 1 } else { year };
    (year, month as u32, day as u32)
}

/// `createPositionResolver` from `lib/utils.ts`, with UTF-16 columns and
/// offsets.
pub struct PositionResolver<'a> {
    text: &'a str,
    line_starts: Vec<usize>,
    line_prefix_units: Vec<usize>,
}

impl<'a> PositionResolver<'a> {
    /// Index the start of every line and its UTF-16 prefix in one pass.
    pub fn new(text: &'a str) -> Self {
        let mut line_starts = vec![0];
        let mut line_prefix_units = vec![0];
        let mut units = 0;
        for (index, character) in text.char_indices() {
            units += character.len_utf16();
            if character == '\n' {
                line_starts.push(index + 1);
                line_prefix_units.push(units);
            }
        }
        Self {
            text,
            line_starts,
            line_prefix_units,
        }
    }

    fn line_index(&self, byte_index: usize) -> usize {
        match self.line_starts.binary_search(&byte_index) {
            Ok(index) => index,
            Err(index) => index.saturating_sub(1),
        }
    }

    /// UTF-16 code-unit offset for a byte offset.
    pub fn utf16_offset(&self, byte_index: usize) -> usize {
        let byte_index = byte_index.min(self.text.len());
        let line = self.line_index(byte_index);
        self.line_prefix_units[line] + utf16_len(&self.text[self.line_starts[line]..byte_index])
    }

    /// One-based line and column (column in UTF-16 code units) for a byte
    /// offset into the text.
    pub fn position(&self, byte_index: usize) -> (usize, usize) {
        let byte_index = byte_index.min(self.text.len());
        let line = self.line_index(byte_index);
        let column = self.utf16_offset(byte_index) - self.line_prefix_units[line] + 1;
        (line + 1, column)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_utf16_units_not_bytes_or_scalars() {
        assert_eq!(utf16_len("abc"), 3);
        assert_eq!(utf16_len("🔥"), 2);
        assert_eq!(utf16_len("café"), 4);
    }

    #[test]
    fn hashes_match_the_typescript_implementation() {
        assert_eq!(hash_string("hello"), "4f9f2cab");
        assert_eq!(hash_string("DevProof"), "99a473aa");
        assert_eq!(hash_string("🔥"), "b02ce137");
        assert_eq!(hash_string("café"), "3308be7c");
        assert_eq!(hash_string("a\r\nb"), "c40663db");
    }

    #[test]
    fn splits_lines_like_a_global_crlf_regex() {
        assert_eq!(split_lines("a\r\nb\nc\r"), vec!["a", "b", "c\r"]);
        assert_eq!(split_lines("a\n"), vec!["a", ""]);
        assert!(split_lines("").is_empty());
        assert_eq!(split_lines("only"), vec!["only"]);
    }

    #[test]
    fn truncates_like_javascript_except_lone_surrogates() {
        assert_eq!(truncate("abcdef", 4), "abc…");
        assert_eq!(truncate("hello world", 4), "hel…");
        assert_eq!(truncate("  spaced   ", 4), "  s…");
        // JavaScript returns "🔥\u{d83d}…" (a lone surrogate); Rust returns a
        // replacement character. Documented limitation.
        assert_eq!(truncate("🔥🔥🔥", 4), "🔥�…");
    }

    #[test]
    fn resolves_positions_with_utf16_columns() {
        let resolver = PositionResolver::new("ab\n🔥x\nz");
        assert_eq!(resolver.position(0), (1, 1));
        assert_eq!(resolver.position(1), (1, 2));
        assert_eq!(resolver.position(3), (2, 1));
        // Byte offset of 'x' is 7; the emoji counts as two UTF-16 units.
        assert_eq!(resolver.position(7), (2, 3));
        assert_eq!(resolver.position(9), (3, 1));
    }

    #[test]
    fn formats_locale_numbers() {
        assert_eq!(to_locale_string(0), "0");
        assert_eq!(to_locale_string(999), "999");
        assert_eq!(to_locale_string(20_000), "20,000");
        assert_eq!(to_locale_string(1_234_567), "1,234,567");
    }

    #[test]
    fn finds_utf16_indexes() {
        assert_eq!(utf16_index_of("abc", "b"), Some(1));
        assert_eq!(utf16_index_of("🔥ab", "a"), Some(2));
        assert_eq!(utf16_index_of("abc", "z"), None);
    }
}
