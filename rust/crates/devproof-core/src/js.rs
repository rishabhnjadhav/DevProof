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

/// Howard Hinnant's days-from-civil algorithm.
fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month_prime = if month > 2 { month - 3 } else { month + 9 } as i64;
    let day_of_year = (153 * month_prime + 2) / 5 + day as i64 - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

/// Parse the ISO date/date-time forms that DevProof generates.
///
/// Date-only values are UTC, like JavaScript. Date-times require `Z` or an
/// explicit offset: JavaScript interprets an offset-less date-time in the
/// host's local time zone, which a local-first core must not do. Anything not
/// recognized is treated as invalid, and `formatDateTime` returns it
/// unchanged (matching JavaScript for invalid dates).
fn parse_iso_datetime(value: &str) -> Option<(i64, u32, u32, u32, u32)> {
    let bytes = value.as_bytes();
    if bytes.len() < 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let year: i64 = value.get(0..4)?.parse().ok()?;
    let month: u32 = value.get(5..7)?.parse().ok()?;
    let day: u32 = value.get(8..10)?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let mut hour = 0u32;
    let mut minute = 0u32;
    let mut second = 0u32;
    let mut offset_seconds: i64 = 0;
    let rest = &value[10..];
    if !rest.is_empty() {
        let separator = rest.as_bytes()[0];
        if separator != b'T' && separator != b't' && separator != b' ' {
            return None;
        }
        let time_and_zone = &rest[1..];
        let zone_start = time_and_zone
            .find(['Z', 'z', '+', '-'])
            .unwrap_or(time_and_zone.len());
        let (time, zone) = time_and_zone.split_at(zone_start);
        let mut parts = time.split(':');
        hour = parts.next()?.parse().ok()?;
        minute = parts.next()?.parse().ok()?;
        if let Some(seconds) = parts.next() {
            let seconds = seconds.split('.').next().unwrap_or(seconds);
            second = seconds.parse().ok()?;
        }
        if parts.next().is_some() || hour > 23 || minute > 59 || second > 60 {
            return None;
        }
        if !zone.is_empty() && !zone.eq_ignore_ascii_case("z") {
            let sign = if zone.starts_with('-') { -1 } else { 1 };
            let digits: String = zone[1..].chars().filter(|c| c.is_ascii_digit()).collect();
            let (hours, minutes) = match digits.len() {
                2 => (digits[0..2].parse::<i64>().ok()?, 0),
                4 => (
                    digits[0..2].parse::<i64>().ok()?,
                    digits[2..4].parse::<i64>().ok()?,
                ),
                _ => return None,
            };
            offset_seconds = sign * (hours * 3_600 + minutes * 60);
        } else if zone.is_empty() {
            // No zone: JavaScript would use the host's local time.
            return None;
        }
    }
    let total_seconds = days_from_civil(year, month, day) * 86_400
        + i64::from(hour) * 3_600
        + i64::from(minute) * 60
        + i64::from(second)
        - offset_seconds;
    let days = total_seconds.div_euclid(86_400);
    let seconds_of_day = total_seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    Some((
        year,
        month,
        day,
        (seconds_of_day / 3_600) as u32,
        ((seconds_of_day % 3_600) / 60) as u32,
    ))
}

/// `formatDateTime` from `lib/utils.ts`.
pub fn format_date_time(iso: &str) -> String {
    match parse_iso_datetime(iso) {
        Some((year, month, day, hour, minute)) => {
            format!("{year:04}-{month:02}-{day:02} {hour:02}:{minute:02} UTC")
        }
        None => iso.to_string(),
    }
}

/// `formatDate` from `lib/utils.ts`.
pub fn format_date(iso: &str) -> String {
    slice_utf16_lossy(&format_date_time(iso), 0, 10)
}

/// `slugify` from `lib/utils.ts`.
pub fn slugify(value: &str, fallback: &str) -> String {
    let lowered = value.to_lowercase();
    let normalized = icu_normalizer::DecomposingNormalizer::new_nfkd().normalize(&lowered);
    let filtered: String = normalized
        .chars()
        .filter(|character| {
            character.is_ascii_alphanumeric()
                || *character == '_'
                || *character == '-'
                || is_whitespace(*character)
        })
        .collect();
    let trimmed = trim(&filtered);
    let mut slug = String::new();
    let mut separator = false;
    for character in trimmed.chars() {
        if is_whitespace(character) || character == '_' || character == '-' {
            if !separator {
                slug.push('-');
                separator = true;
            }
        } else {
            slug.push(character);
            separator = false;
        }
    }
    let slug = slug.trim_matches('-');
    let slug = slice_utf16_lossy(slug, 0, 72);
    if slug.is_empty() {
        fallback.to_string()
    } else {
        slug
    }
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
    fn formats_dates_like_javascript_utc() {
        assert_eq!(
            format_date_time("2026-11-24T09:42:30.000Z"),
            "2026-11-24 09:42 UTC"
        );
        assert_eq!(
            format_date_time("2026-11-24T09:42:30+02:00"),
            "2026-11-24 07:42 UTC"
        );
        assert_eq!(format_date_time("2026-11-24"), "2026-11-24 00:00 UTC");
        assert_eq!(format_date_time("not a date"), "not a date");
        assert_eq!(format_date_time(""), "");
        assert_eq!(format_date("2026-11-24T09:42:30.000Z"), "2026-11-24");
    }

    #[test]
    fn slugifies_like_javascript() {
        assert_eq!(slugify("Hello World!", "fallback"), "hello-world");
        assert_eq!(slugify("Café déjà vu", "fallback"), "cafe-deja-vu");
        assert_eq!(slugify("--a__b  c--", "fallback"), "a-b-c");
        assert_eq!(slugify("🔥🔥", "fallback"), "fallback");
        assert_eq!(slugify(&"a".repeat(100), "fallback").len(), 72);
    }

    #[test]
    fn finds_utf16_indexes() {
        assert_eq!(utf16_index_of("abc", "b"), Some(1));
        assert_eq!(utf16_index_of("🔥ab", "a"), Some(2));
        assert_eq!(utf16_index_of("abc", "z"), None);
    }
}
