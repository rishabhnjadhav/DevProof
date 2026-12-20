//! Regex backend with explicit engine selection.
//!
//! DevProof's TypeScript patterns are ECMAScript regular expressions. Rust's
//! `regex` crate is much faster, but it uses Rust regex semantics and lacks
//! lookaround and backreferences. This module translates the ECMAScript
//! semantics that `regex` does not share, and keeps an ECMAScript engine
//! (`regress`) for the patterns that need features `regex` cannot express.
//!
//! Translation performed by [`translate_js_pattern`]:
//!
//! | ECMAScript | Rust `regex` output | Reason |
//! | --- | --- | --- |
//! | `\d` | `[0-9]` | JS `\d` is ASCII even with the `u` flag |
//! | `\w` | `[A-Za-z0-9_]` | JS `\w` is ASCII even with the `u` flag |
//! | `\s` | explicit JS whitespace class | JS includes U+FEFF and excludes U+0085 |
//! | `\b` | `(?-u:\b)` | JS word boundaries are ASCII |
//! | `.` | `[^\n\r\u{2028}\u{2029}]` | JS dot excludes all line terminators |
//! | `i` flag | ASCII `[aA]` expansion | JS non-`u` case folding is not Unicode folding |
//!
//! Patterns with bounded repetition over `.` or a negated class are unsafe to
//! translate: JavaScript counts UTF-16 code units, Rust counts scalar values.
//! Those patterns stay on the ECMAScript engine (see `analysis.rs`).
//!
//! The `g` flag is not translated: iteration is expressed with
//! [`Matcher::captures_iter`] or [`Matcher::replace_all`].

use regex::Regex as RustRegex;
use regress::Regex as EcmaRegex;
use std::ops::Range;

/// ECMAScript `\s`: WhiteSpace + LineTerminator.
const JS_WHITESPACE: &str = r"\t\n\x0B\x0C\r \u{A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}";

const JS_DOT: &str = r"[^\n\r\u{2028}\u{2029}]";

/// DevProof patterns have at most four capture groups; the inline array keeps
/// matching allocation-free.
const MAX_GROUPS: usize = 8;

/// One match with all capture group ranges.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MatchInfo<'t> {
    text: &'t str,
    groups: [Option<Range<usize>>; MAX_GROUPS],
    len: usize,
}

impl<'t> MatchInfo<'t> {
    fn new(text: &'t str, ranges: impl Iterator<Item = Option<Range<usize>>>) -> Self {
        let mut groups: [Option<Range<usize>>; MAX_GROUPS] = std::array::from_fn(|_| None);
        let mut len = 0;
        for (slot, range) in groups.iter_mut().zip(ranges) {
            *slot = range;
            len += 1;
        }
        Self { text, groups, len }
    }

    /// The full match.
    pub fn as_str(&self) -> &'t str {
        &self.text[self.range()]
    }

    /// Byte range of the full match.
    pub fn range(&self) -> Range<usize> {
        self.groups[0].clone().expect("group 0 always matches")
    }

    /// Byte offset where the full match starts.
    pub fn start(&self) -> usize {
        self.range().start
    }

    /// Byte offset where the full match ends.
    pub fn end(&self) -> usize {
        self.range().end
    }

    /// Byte range of one capture group.
    pub fn group_range(&self, index: usize) -> Option<Range<usize>> {
        if index >= self.len {
            return None;
        }
        self.groups[index].clone()
    }

    /// Text of one capture group.
    pub fn group(&self, index: usize) -> Option<&'t str> {
        self.group_range(index).map(|range| &self.text[range])
    }

    /// All group ranges (index 0 is the full match).
    pub fn groups(&self) -> &[Option<Range<usize>>] {
        &self.groups[..self.len]
    }
}

/// A compiled pattern backed by one of the two engines.
pub enum Matcher {
    /// Rust `regex`: fast, no lookaround or backreferences.
    Rust(RustRegex),
    /// `regress`: ECMAScript semantics for lookaround/backreferences.
    Ecma(EcmaRegex),
}

impl Matcher {
    /// Compile a pattern that `regex` can express.
    ///
    /// Panics on an untranslatable pattern: all patterns are static and are
    /// covered by tests, so this is a build-time invariant, not user input.
    pub fn rust(source: &str, case_insensitive: bool) -> Self {
        let translated = translate_js_pattern(source, case_insensitive)
            .unwrap_or_else(|error| panic!("cannot translate {source:?}: {error}"));
        let compiled = RustRegex::new(&translated).unwrap_or_else(|error| {
            panic!("translated pattern {translated:?} from {source:?} is invalid: {error}")
        });
        Matcher::Rust(compiled)
    }

    /// Compile a pattern on the ECMAScript engine.
    pub fn ecma(source: &str, flags: &str) -> Self {
        Self::try_ecma(source, flags)
            .unwrap_or_else(|error| panic!("invalid ECMAScript pattern {source:?}: {error}"))
    }

    /// Compile a pattern on the ECMAScript engine, returning the engine's
    /// error instead of panicking (used for user-supplied patterns).
    pub fn try_ecma(source: &str, flags: &str) -> Result<Self, String> {
        EcmaRegex::with_flags(source, flags)
            .map(Matcher::Ecma)
            .map_err(|error| error.to_string())
    }

    /// Whether the pattern matches anywhere.
    pub fn is_match(&self, text: &str) -> bool {
        match self {
            Matcher::Rust(regex) => regex.is_match(text),
            Matcher::Ecma(regex) => regex.find(text).is_some(),
        }
    }

    /// First match with its capture groups.
    pub fn find<'t>(&self, text: &'t str) -> Option<MatchInfo<'t>> {
        match self {
            Matcher::Rust(regex) => regex.captures(text).map(|captures| {
                MatchInfo::new(
                    text,
                    (0..captures.len())
                        .map(|index| captures.get(index).map(|matched| matched.range())),
                )
            }),
            Matcher::Ecma(regex) => regex.find(text).map(|matched| {
                MatchInfo::new(
                    text,
                    (0..matched.groups().count()).map(|index| matched.group(index)),
                )
            }),
        }
    }

    /// Every match with its capture groups.
    pub fn captures_iter<'r, 't>(
        &'r self,
        text: &'t str,
    ) -> Box<dyn Iterator<Item = MatchInfo<'t>> + 'r>
    where
        't: 'r,
    {
        match self {
            Matcher::Rust(regex) => Box::new(regex.captures_iter(text).map(move |captures| {
                MatchInfo::new(
                    text,
                    (0..captures.len())
                        .map(|index| captures.get(index).map(|matched| matched.range())),
                )
            })),
            Matcher::Ecma(regex) => Box::new(regex.find_iter(text).map(move |matched| {
                MatchInfo::new(
                    text,
                    (0..matched.groups().count()).map(|index| matched.group(index)),
                )
            })),
        }
    }

    /// Replace the first match. The replacement is literal (no `$` expansion);
    /// every DevProof replacement is literal.
    pub fn replace_first(&self, text: &str, replacement: &str) -> String {
        match self.find(text) {
            Some(matched) => {
                let range = matched.range();
                format!(
                    "{}{}{}",
                    &text[..range.start],
                    replacement,
                    &text[range.end..]
                )
            }
            None => text.to_string(),
        }
    }

    /// Replace every match with a literal replacement.
    pub fn replace_all(&self, text: &str, replacement: &str) -> String {
        let ranges: Vec<Range<usize>> = self
            .captures_iter(text)
            .map(|matched| matched.range())
            .collect();
        if ranges.is_empty() {
            return text.to_string();
        }
        let mut output = String::with_capacity(text.len());
        let mut cursor = 0;
        for range in ranges {
            if range.start < cursor {
                continue;
            }
            output.push_str(&text[cursor..range.start]);
            output.push_str(replacement);
            cursor = range.end;
        }
        output.push_str(&text[cursor..]);
        output
    }
}

/// Translate ECMAScript pattern syntax and semantics to Rust `regex`.
///
/// Returns an error for constructs that cannot be translated without risking a
/// semantic change. Callers must then keep the pattern on the ECMAScript
/// engine (or extend this function deliberately).
pub fn translate_js_pattern(source: &str, case_insensitive: bool) -> Result<String, String> {
    let characters: Vec<char> = source.chars().collect();
    let mut output = String::with_capacity(source.len() + 32);
    let mut index = 0;
    let mut in_class = false;

    while index < characters.len() {
        let character = characters[index];
        if character == '\\' {
            let next = *characters
                .get(index + 1)
                .ok_or_else(|| "pattern ends with a backslash".to_string())?;
            match next {
                'd' => output.push_str(if in_class { "0-9" } else { "[0-9]" }),
                'D' if !in_class => output.push_str("[^0-9]"),
                'w' => output.push_str(if in_class {
                    "A-Za-z0-9_"
                } else {
                    "[A-Za-z0-9_]"
                }),
                'W' if !in_class => output.push_str("[^A-Za-z0-9_]"),
                's' => {
                    if in_class {
                        output.push_str(JS_WHITESPACE);
                    } else {
                        output.push('[');
                        output.push_str(JS_WHITESPACE);
                        output.push(']');
                    }
                }
                'S' if !in_class => {
                    output.push_str("[^");
                    output.push_str(JS_WHITESPACE);
                    output.push(']');
                }
                'b' => {
                    if in_class {
                        // Inside a class, ECMAScript `\b` is a backspace.
                        output.push_str("\\x08");
                    } else {
                        output.push_str("(?-u:\\b)");
                    }
                }
                'B' => output.push_str(if in_class { "\\B" } else { "(?-u:\\B)" }),
                '/' => output.push('/'),
                _ => {
                    output.push('\\');
                    output.push(next);
                }
            }
            index += 2;
            continue;
        }

        if in_class {
            // A case-insensitive ASCII letter range expands to both cases,
            // for example `a-f` becomes `a-fA-F`.
            if case_insensitive
                && character.is_ascii_alphabetic()
                && characters.get(index + 1) == Some(&'-')
            {
                let Some(&end) = characters.get(index + 2) else {
                    return Err("range is missing its end".to_string());
                };
                if !end.is_ascii_alphabetic() {
                    return Err(format!(
                        "case-insensitive range {character:?}-{end:?} is not supported"
                    ));
                }
                if character.is_ascii_lowercase() != end.is_ascii_lowercase() {
                    return Err(format!(
                        "mixed-case range {character:?}-{end:?} is not supported"
                    ));
                }
                output.push_str(&format!(
                    "{}-{}{}-{}",
                    character.to_ascii_lowercase(),
                    end.to_ascii_lowercase(),
                    character.to_ascii_uppercase(),
                    end.to_ascii_uppercase()
                ));
                index += 3;
                continue;
            }
            match character {
                ']' => {
                    in_class = false;
                    output.push(']');
                }
                '[' => output.push_str("\\["),
                '.' => output.push('.'),
                letter if case_insensitive && letter.is_ascii_alphabetic() => {
                    if characters.get(index + 1) == Some(&'-') {
                        return Err(format!(
                            "case-insensitive letter range starting at {letter:?} is not supported"
                        ));
                    }
                    output.push(letter);
                    output.push(if letter.is_ascii_lowercase() {
                        letter.to_ascii_uppercase()
                    } else {
                        letter.to_ascii_lowercase()
                    });
                }
                other => output.push(other),
            }
        } else {
            match character {
                '[' => {
                    in_class = true;
                    output.push('[');
                }
                '.' => output.push_str(JS_DOT),
                letter if case_insensitive && letter.is_ascii_alphabetic() => {
                    output.push('[');
                    output.push(letter.to_ascii_lowercase());
                    output.push(letter.to_ascii_uppercase());
                    output.push(']');
                }
                other => output.push(other),
            }
        }
        index += 1;
    }

    if in_class {
        return Err("unclosed character class".to_string());
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matches(pattern: &str, case_insensitive: bool, text: &str) -> bool {
        Matcher::rust(pattern, case_insensitive).is_match(text)
    }

    #[test]
    fn translates_ascii_character_classes() {
        assert!(matches(r"\d+", false, "123"));
        assert!(!matches(r"\d+", false, "١٢٣"));
        assert!(matches(r"\w+", false, "a_Z9"));
        assert!(!matches(r"\w+", false, "é"));
        assert!(matches(r"\bfoo\b", false, "a foo b"));
        assert!(!matches(r"\bfoo\b", false, "afoob"));
    }

    #[test]
    fn translates_javascript_whitespace() {
        // JS \s includes the BOM and excludes NEL.
        assert!(matches(r"\s", false, "\u{feff}"));
        assert!(matches(r"\s", false, "\u{00a0}"));
        assert!(matches(r"\s", false, "\n"));
        assert!(!matches(r"\s", false, "\u{0085}"));
        assert!(!matches(r"\s", false, "x"));
    }

    #[test]
    fn translates_javascript_dot() {
        assert!(matches(r"^.$", false, "é"));
        assert!(!matches(r"^.$", false, "\n"));
        assert!(!matches(r"^.$", false, "\r"));
        assert!(!matches(r"^.$", false, "\u{2028}"));
        // JS non-u dot matches one UTF-16 unit; Rust matches one scalar. The
        // port documents this and keeps bounded-dot patterns on regress.
        assert!(matches(r"^.$", false, "🔥"));
    }

    #[test]
    fn translates_case_insensitivity_to_ascii_folding() {
        assert!(matches("error", true, "ERROR"));
        assert!(matches("error", true, "Error"));
        // JS non-u /i does not apply Unicode case folding.
        assert!(!matches("s", true, "ſ"));
        assert!(!matches("k", true, "\u{212a}"));
        assert!(matches(r"[T ]", true, "t"));
    }

    #[test]
    fn keeps_backreference_patterns_out_of_the_rust_engine_contract() {
        // The translator does not reject backreferences by itself; analysis.rs
        // must classify such patterns as `Matcher::ecma`.
        assert!(translate_js_pattern(r"(['\x22])\1", false).is_ok());
    }

    #[test]
    fn expands_case_insensitive_ranges() {
        assert!(matches("[a-z]+", true, "ABC"));
        assert!(matches("[0-9a-f]+", true, "DEAD"));
        assert!(translate_js_pattern("[A-z]", true).is_err());
    }
}
