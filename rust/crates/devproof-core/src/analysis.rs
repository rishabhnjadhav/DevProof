//! Log parsing and analysis, ported from `lib/analysis.ts`.
//!
//! The TypeScript implementation is the behavioural reference. Every rule,
//! cap, ordering decision and note string is preserved. Regex matching uses
//! the hybrid backend in [`crate::matcher`]: Rust `regex` for patterns whose
//! ECMAScript semantics can be translated exactly, and `regress` for the two
//! patterns that need backreferences or UTF-16-counted bounded repetition.
//!
//! Deliberate limits of the port:
//! - JavaScript strings are UTF-16. Lengths, hashes, columns and truncation are
//!   computed in UTF-16 units, but a slice that would split a surrogate pair
//!   yields U+FFFD in Rust instead of a lone surrogate.
//! - `localeCompare` collation depends on the host ICU data in TypeScript; the
//!   Rust port pins ICU4X root collation (see `js::locale_compare`).

use crate::js;
use crate::matcher::{MatchInfo, Matcher};
use crate::types::{
    AnalysisResult, ErrorFinding, FileReference, FileReferenceSource, FindingLevel, LevelCounts,
    LogLevel, LogSection, RelatedEntry, RelatedRelation, RepeatedGroup, RepeatedOccurrence,
    SectionAnalysis, StackFrame, StackLanguage, TimestampFinding, TimestampFormat, WarningFinding,
};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

/// Analysis limits from `LIMITS` in `lib/constants.ts`.
pub const ANALYSIS_MAX_LINES: usize = 20_000;
pub const ANALYSIS_MAX_ERRORS: usize = 300;
pub const ANALYSIS_MAX_FRAMES: usize = 1_000;
pub const ANALYSIS_MAX_WARNINGS: usize = 300;
pub const ANALYSIS_MAX_REPEATED: usize = 60;
pub const ANALYSIS_MAX_RELATED: usize = 120;

/// Inline caps from `lib/analysis.ts`.
const MAX_TIMESTAMPS: usize = 500;
const MAX_FILE_REFERENCES: usize = 300;
const MAX_STACK_BEFORE: usize = 200;
const MAX_STACK_AFTER: usize = 240;
const MAX_STACK_CHARS: usize = 20_000;
const MAX_RELATED_ERRORS: usize = 80;

static LEVEL_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"(?:^|[\s[\](){}:;,!-])(FATAL|CRITICAL|ERROR|ERR|WARN|WARNING|INFO|NOTICE|DEBUG|TRACE)(?:$|[\s\](){}:;,!-])",
        true,
    )
});

static EXCEPTION_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"\b((?:[a-z_][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error)|(?:[a-z_][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error))\b",
        false,
    )
});

// The TypeScript pattern is `\bError\b(?=\s*[:[])`. Only match existence is
// used, so the lookahead is translated to a consuming suffix with the same
// truth value.
static BARE_ERROR_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"\bError\b\s*[:[]", false));

static PANIC_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"\bpanic:", false));

static ERROR_MARKER_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"(?:^|[\s:[])(?:Uncaught|Unhandled|Caused by:|panic:|fatal error|segmentation fault|core dumped|npm ERR!|BUILD FAILED|BUILD ERROR|FAILED\b|FAIL\b|Traceback \(most recent call last\):)",
        true,
    )
});

static HTTP_ERROR_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"\b(?:HTTP/\d(?:\.\d)?\s+|status(?:Code)?\s*[:=]?\s*|response\s+)(5\d{2})\b|\b(?:500|501|502|503|504|507|508)\s+(?:Internal Server Error|Not Implemented|Bad Gateway|Service Unavailable|Gateway Timeout|Insufficient Storage|Loop Detected)\b",
        true,
    )
});

static STACK_HEADER_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"^\s*(?:Traceback \(most recent call last\):|Caused by:|Uncaught|Unhandled|Suppressed:|The above exception|\.\.\.\s+\d+\s+more)",
        false,
    )
});

static PYTHON_FILE_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r#"^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+?))?\s*$"#,
        false,
    )
});

static JS_FRAME_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"^\s*at\s+(?:(?:async\s+)?(.+?)\s+\((.*?)\)|(.+?))\s*$",
        false,
    )
});

static JAVA_FRAME_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\s*at\s+([\w.$<>]+)\(([^():]+)(?::(\d+))?\)\s*$", false));

static DOTNET_FRAME_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"^\s*at\s+([\w.<>+`]+)\(([^)]*)\)(?:\s+in\s+(.+?):line\s+(\d+))?\s*$",
        false,
    )
});

static GO_FRAME_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\s+([\w./\\-]+\.go):(\d+)(?:\s+\+0x[0-9a-f]+)?\s*$", true));

static RUBY_FRAME_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\s*(.+?):(\d+):in\s+[`'](.+)'\s*$", false));

static GENERIC_FRAME_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"^\s*(?:at\s+)?([\w./\\-]+\.[A-Za-z][A-Za-z0-9]{0,11}):(\d+)(?::(\d+))?\s*$",
        false,
    )
});

static LOCATION_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^(.+):(\d+):(\d+)$", false));

static SIMPLE_LOCATION_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^([^()]+):(\d+):(\d+)$", false));

static TRACEBACK_ONLY_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\s*Traceback \(most recent call last\):\s*$", false));

static COLON_WITH_CONTENT_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r":\s*\S", false));

static INDENTED_CONTINUATION_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\s{2,}\S", false));

/// `^\s*at\s+` without running a regex.
fn starts_with_at(line: &str) -> bool {
    let rest = js::trim_start(line);
    rest.strip_prefix("at")
        .and_then(|tail| tail.chars().next())
        .is_some_and(js::is_whitespace)
}

/// `^\s{2,}` without running a regex.
fn starts_with_two_whitespace(line: &str) -> bool {
    let mut characters = line.chars();
    matches!(
        (characters.next(), characters.next()),
        (Some(first), Some(second)) if js::is_whitespace(first) && js::is_whitespace(second)
    )
}

static ASYNC_PREFIX_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"^async\s+", false));

static DOTNET_MEMBER_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"\.[A-Za-z]{2,}\([^)]*\)", false));

static FILE_URL_PREFIX_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"^file://", false));

static WARNING_WORD_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"\bwarning\b", true));

static TRAILING_WHITESPACE_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"\s+$", false));

static CLEAN_ISO_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\[?\d{4}-\d{2}-\d{2}[T ][^\s\]]+\]?\s*[-|:]?\s*", true));

static CLEAN_SYSLOG_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"^\[?[A-Z][a-z]{2}\s{1,2}\d{1,2}\s\d{2}:\d{2}:\d{2}\]?\s*[-|:]?\s*",
        false,
    )
});

static CLEAN_TIME_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\[?\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\]?\s*[-|:]?\s*", false));

static CLEAN_DASH_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"^[-–—:|]\s*", false));

static CLEAN_BRACKETS_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^(?:\[[^\]]{1,48}\]\s*){1,2}", false));

static CLEAN_EXCEPTION_SEPARATOR_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"^\s*[:\-–—]\s*", false));

static CAUSED_BY_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"^Caused by:\s*", true));

static QUOTES_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r#"^["'`]|["'`]$"#, false));

static UUID_RE: LazyLock<Matcher> = LazyLock::new(|| {
    Matcher::rust(
        r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b",
        false,
    )
});

static HEX_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"\b0x[0-9a-f]+\b", false));

static NUMBER_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::rust(r"\b\d+(?:\.\d+)?(?:ms|s|m|h|kb|mb|gb)?\b", false));

static QUOTED_STRING_RE: LazyLock<Matcher> =
    LazyLock::new(|| Matcher::ecma(r#"(['"`])(?:\\.|(?!\1).){0,200}\1"#, "g"));

static WHITESPACE_RE: LazyLock<Matcher> = LazyLock::new(|| Matcher::rust(r"\s+", false));

const FILE_EXTENSIONS: &str = "ts|tsx|js|jsx|mjs|cjs|py|pyi|java|kt|kts|cs|go|rb|rs|php|swift|c|cc|cpp|cxx|h|hpp|sql|json|jsonc|ya?ml|toml|ini|conf|env|log|txt|md|html|css|scss|sh|bash|zsh|ps1|bat|cmd|gradle|xml|proto|graphql|gql|vue|svelte|astro";

static FILE_TEXT_RE: LazyLock<Matcher> = LazyLock::new(|| {
    let pattern = format!(
        r#"(?:^|[\s("'`=])((?:(?:[A-Za-z]:[\\/]|\.{{1,2}}[\\/]|/)?(?:[\w.@+-]+[\\/])+[\w.@+-]+\.(?:{ext}))|(?:[\w.@+-]+\.(?:{ext})))(?::(\d+))?(?::(\d+))?"#,
        ext = FILE_EXTENSIONS
    );
    Matcher::rust(&pattern, false)
});

struct TimestampPattern {
    regex: Matcher,
    format: TimestampFormat,
    group: Option<usize>,
}

static TIMESTAMP_PATTERNS: LazyLock<Vec<TimestampPattern>> = LazyLock::new(|| {
    vec![
        TimestampPattern {
            regex: Matcher::rust(
                r"\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?\b",
                false,
            ),
            format: TimestampFormat::Iso,
            group: None,
        },
        TimestampPattern {
            regex: Matcher::ecma(r"\[(\d{4}-\d{2}-\d{2}[^\]]{0,40})\]", ""),
            format: TimestampFormat::Bracketed,
            group: Some(1),
        },
        TimestampPattern {
            regex: Matcher::rust(r"\b[A-Z][a-z]{2}\s{1,2}\d{1,2}\s\d{2}:\d{2}:\d{2}\b", false),
            format: TimestampFormat::Syslog,
            group: None,
        },
        TimestampPattern {
            regex: Matcher::rust(
                r"\b\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?\b",
                false,
            ),
            format: TimestampFormat::DateTime,
            group: None,
        },
        TimestampPattern {
            regex: Matcher::rust(r"\b\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?\b", false),
            format: TimestampFormat::Time,
            group: None,
        },
    ]
});

#[derive(Debug, Clone)]
struct ParsedFrame {
    function_name: Option<String>,
    file: Option<String>,
    line_number: Option<usize>,
    column: Option<usize>,
    language: StackLanguage,
}

#[derive(Debug, Clone)]
struct DetectedTimestamp {
    value: String,
    format: TimestampFormat,
}

fn group<'text>(matched: &MatchInfo<'text>, index: usize) -> Option<&'text str> {
    matched.group(index)
}

fn level_map(value: &str) -> Option<LogLevel> {
    match value.to_ascii_lowercase().as_str() {
        "fatal" | "critical" => Some(LogLevel::Fatal),
        "error" | "err" => Some(LogLevel::Error),
        "warn" | "warning" => Some(LogLevel::Warn),
        "info" | "notice" => Some(LogLevel::Info),
        "debug" => Some(LogLevel::Debug),
        "trace" => Some(LogLevel::Trace),
        _ => None,
    }
}

fn detect_level(line: &str) -> LogLevel {
    let Some(matched) = LEVEL_RE.find(line) else {
        return LogLevel::Unknown;
    };
    group(&matched, 1)
        .and_then(level_map)
        .unwrap_or(LogLevel::Unknown)
}

fn detect_timestamp(line: &str) -> Option<DetectedTimestamp> {
    let mut best: Option<(usize, DetectedTimestamp)> = None;
    for pattern in TIMESTAMP_PATTERNS.iter() {
        let Some(matched) = pattern.regex.find(line) else {
            continue;
        };
        let value = match pattern.group {
            Some(index) => group(&matched, index).map(str::to_string),
            None => Some(matched.as_str().to_string()),
        };
        let Some(value) = value else {
            continue;
        };
        if best
            .as_ref()
            .is_none_or(|(index, _)| matched.start() < *index)
        {
            best = Some((
                matched.start(),
                DetectedTimestamp {
                    value,
                    format: pattern.format,
                },
            ));
            // Nothing can start before 0, and later patterns lose ties.
            if matched.start() == 0 {
                break;
            }
        }
    }
    best.map(|(_, timestamp)| timestamp)
}

fn parse_frame(line: &str) -> Option<ParsedFrame> {
    let trimmed = js::trim(line);
    if trimmed.is_empty() || js::utf16_len(trimmed) > 2_000 {
        return None;
    }

    if line.contains("File \"") {
        if let Some(matched) = PYTHON_FILE_RE.find(line) {
            return Some(ParsedFrame {
                file: group(&matched, 1).map(str::to_string),
                line_number: group(&matched, 2).and_then(|value| value.parse().ok()),
                function_name: group(&matched, 3)
                    .map(js::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string),
                column: None,
                language: StackLanguage::Python,
            });
        }
    }

    let at_prefix = starts_with_at(line);
    if at_prefix {
        if let Some(matched) = JS_FRAME_RE.find(line) {
            let function_name = group(&matched, 1).map(js::trim);
            let location = group(&matched, 2)
                .or_else(|| group(&matched, 3))
                .unwrap_or("");
            let location = ASYNC_PREFIX_RE.replace_first(js::trim(location), "");
            if let Some(location_match) = LOCATION_RE.find(&location) {
                let file = group(&location_match, 1).unwrap_or("");
                if !js::contains_whitespace(file) {
                    return Some(ParsedFrame {
                        function_name: function_name
                            .map(|value| ASYNC_PREFIX_RE.replace_first(value, "")),
                        file: Some(FILE_URL_PREFIX_RE.replace_first(file, "")),
                        line_number: group(&location_match, 2).and_then(|value| value.parse().ok()),
                        column: group(&location_match, 3).and_then(|value| value.parse().ok()),
                        language: StackLanguage::Javascript,
                    });
                }
            }
            if let Some(function_name) = function_name.filter(|value| !value.is_empty()) {
                if !location.is_empty() {
                    if let Some(simple) = SIMPLE_LOCATION_RE.find(&location) {
                        let file = group(&simple, 1).unwrap_or("");
                        return Some(ParsedFrame {
                            function_name: Some(function_name.to_string()),
                            file: Some(FILE_URL_PREFIX_RE.replace_first(file, "")),
                            line_number: group(&simple, 2).and_then(|value| value.parse().ok()),
                            column: group(&simple, 3).and_then(|value| value.parse().ok()),
                            language: StackLanguage::Javascript,
                        });
                    }
                }
            }
        }

        if let Some(matched) = JAVA_FRAME_RE.find(line) {
            return Some(ParsedFrame {
                function_name: group(&matched, 1).map(str::to_string),
                file: group(&matched, 2).map(str::to_string),
                line_number: group(&matched, 3).and_then(|value| value.parse().ok()),
                column: None,
                language: StackLanguage::Java,
            });
        }

        if let Some(matched) = DOTNET_FRAME_RE.find(line) {
            let has_file = group(&matched, 3).is_some_and(|value| !value.is_empty());
            if has_file || DOTNET_MEMBER_RE.is_match(line) {
                return Some(ParsedFrame {
                    function_name: group(&matched, 1).map(str::to_string),
                    file: group(&matched, 3).map(str::to_string),
                    line_number: group(&matched, 4).and_then(|value| value.parse().ok()),
                    column: None,
                    language: StackLanguage::Dotnet,
                });
            }
        }
    }

    if line.contains(".go:") {
        if let Some(matched) = GO_FRAME_RE.find(line) {
            return Some(ParsedFrame {
                function_name: None,
                file: group(&matched, 1).map(str::to_string),
                line_number: group(&matched, 2).and_then(|value| value.parse().ok()),
                column: None,
                language: StackLanguage::Go,
            });
        }
    }

    if line.contains(":in ") {
        if let Some(matched) = RUBY_FRAME_RE.find(line) {
            return Some(ParsedFrame {
                function_name: group(&matched, 3).map(js::trim).map(str::to_string),
                file: group(&matched, 1).map(js::trim).map(str::to_string),
                line_number: group(&matched, 2).and_then(|value| value.parse().ok()),
                column: None,
                language: StackLanguage::Ruby,
            });
        }
    }

    // A bare file:line line is only a frame when indented or prefixed with "at".
    if (at_prefix || starts_with_two_whitespace(line)) && line.contains('.') {
        if let Some(matched) = GENERIC_FRAME_RE.find(line) {
            return Some(ParsedFrame {
                function_name: None,
                file: group(&matched, 1).map(str::to_string),
                line_number: group(&matched, 2).and_then(|value| value.parse().ok()),
                column: group(&matched, 3).and_then(|value| value.parse().ok()),
                language: StackLanguage::Generic,
            });
        }
    }

    None
}

fn find_exception_type(raw: &str) -> Option<String> {
    if let Some(matched) = EXCEPTION_RE.find(raw) {
        return group(&matched, 1).map(str::to_string);
    }
    if BARE_ERROR_RE.is_match(raw) {
        return Some("Error".to_string());
    }
    if PANIC_RE.is_match(raw) {
        return Some("panic".to_string());
    }
    None
}

fn is_error_line(raw: &str, level: LogLevel, frame: Option<&ParsedFrame>) -> bool {
    if frame.is_some() {
        return false;
    }
    if level == LogLevel::Error || level == LogLevel::Fatal {
        return true;
    }
    if TRACEBACK_ONLY_RE.is_match(raw) {
        return false;
    }
    if ERROR_MARKER_RE.is_match(raw) {
        return true;
    }
    if HTTP_ERROR_RE.is_match(raw) {
        return true;
    }
    if EXCEPTION_RE.is_match(raw) && COLON_WITH_CONTENT_RE.is_match(raw) {
        return true;
    }
    false
}

/// Replace the level token and its leading separator with a space, keeping the
/// trailing separator. `LEVEL_RE` consumes the trailing boundary for speed,
/// while the TypeScript lookahead does not.
fn replace_level(value: &str) -> String {
    let Some(matched) = LEVEL_RE.find(value) else {
        return value.to_string();
    };
    let end = matched
        .group_range(1)
        .map(|range| range.end)
        .unwrap_or_else(|| matched.end());
    format!("{}{}{}", &value[..matched.start()], " ", &value[end..])
}

fn clean_message(raw: &str, exception_type: Option<&str>) -> String {
    let mut value = js::trim(raw).to_string();

    value = CLEAN_ISO_RE.replace_first(&value, "");
    value = CLEAN_SYSLOG_RE.replace_first(&value, "");
    value = CLEAN_TIME_RE.replace_first(&value, "");

    value = replace_level(&value);
    value = js::trim(&value).to_string();
    value = CLEAN_DASH_RE.replace_first(&value, "");
    value = CLEAN_BRACKETS_RE.replace_first(&value, "");

    if let Some(exception_type) = exception_type {
        if let Some(index) = js::utf16_index_of(&value, exception_type) {
            value = js::slice_utf16_lossy(
                &value,
                index + js::utf16_len(exception_type),
                js::utf16_len(&value),
            );
            value = CLEAN_EXCEPTION_SEPARATOR_RE
                .replace_first(&value, "")
                .to_string();
        }
    }

    value = CAUSED_BY_RE.replace_first(&value, "");
    value = js::trim(&value).to_string();
    value = QUOTES_RE.replace_all(&value, "");
    value = js::trim(&value).to_string();

    let fallback = js::trim(raw);
    js::truncate(if value.is_empty() { fallback } else { &value }, 8_000)
}

fn is_indented_continuation(line: &str) -> bool {
    INDENTED_CONTINUATION_RE.is_match(line)
        && !LEVEL_RE.is_match(line)
        && !TIMESTAMP_PATTERNS[0].regex.is_match(line)
}

/// Per-line facts that `extractStack` re-checks many times.
#[derive(Debug, Clone, Copy)]
struct LineScan {
    blank: bool,
    header: bool,
    continuation: bool,
}

fn scan_lines(lines: &[&str]) -> Vec<LineScan> {
    lines
        .iter()
        .map(|text| LineScan {
            blank: js::trim(text).is_empty(),
            header: STACK_HEADER_RE.is_match(text),
            continuation: is_indented_continuation(text),
        })
        .collect()
}

fn extract_stack(
    lines: &[&str],
    scan: &[LineScan],
    index: usize,
    frames_by_line: &HashSet<usize>,
    error_lines: &HashSet<usize>,
) -> (String, usize) {
    let mut start = index;
    let mut steps = 0;
    while start > 0 && steps < MAX_STACK_BEFORE {
        let previous = start - 1;
        let info = scan[previous];
        let is_frame = frames_by_line.contains(&previous);
        if is_frame
            || info.header
            || (info.blank && start >= 2 && frames_by_line.contains(&(start - 2)))
            || info.continuation
        {
            start = previous;
        } else {
            break;
        }
        steps += 1;
    }

    let mut end = index;
    let mut steps = 0;
    while end + 1 < lines.len() && steps < MAX_STACK_AFTER {
        let next = end + 1;
        let info = scan[next];
        let is_frame = frames_by_line.contains(&next);
        let is_error = error_lines.contains(&next);
        if is_frame
            || info.header
            || is_error
            || info.continuation
            || (info.blank && next + 1 < lines.len() && frames_by_line.contains(&(next + 1)))
        {
            end = next;
        } else {
            break;
        }
        steps += 1;
    }

    // Build the joined, trailing-whitespace-trimmed stack while counting frames
    // against the already-parsed line map. Only a line cut by the 20k character
    // cap needs to be parsed again.
    let mut joined = String::new();
    let mut units = 0;
    let mut frame_count = 0;
    for (offset, line) in lines[start..=end].iter().enumerate() {
        if offset > 0 {
            if units >= MAX_STACK_CHARS {
                break;
            }
            joined.push('\n');
            units += 1;
        }
        let trimmed = TRAILING_WHITESPACE_RE.replace_first(line, "");
        let line_units = js::utf16_len(&trimmed);
        if units + line_units <= MAX_STACK_CHARS {
            if !trimmed.is_empty() && frames_by_line.contains(&(start + offset)) {
                frame_count += 1;
            }
            joined.push_str(&trimmed);
            units += line_units;
        } else {
            let partial = js::slice_utf16_lossy(&trimmed, 0, MAX_STACK_CHARS - units);
            if !js::trim(&partial).is_empty() && parse_frame(&partial).is_some() {
                frame_count += 1;
            }
            joined.push_str(&partial);
            break;
        }
    }
    (joined, frame_count)
}

/// `normalizeRepeatedMessage` from `lib/analysis.ts`.
pub fn normalize_repeated_message(message: &str) -> String {
    let value = message.to_lowercase();
    let value = UUID_RE.replace_all(&value, "<uuid>");
    let value = HEX_RE.replace_all(&value, "<hex>");
    let value = NUMBER_RE.replace_all(&value, "<n>");
    let value = QUOTED_STRING_RE.replace_all(&value, "<str>");
    WHITESPACE_RE.replace_all(&value, " ").trim().to_string()
}

fn infer_language(frames: &[StackFrame]) -> Option<StackLanguage> {
    let mut counts: Vec<(StackLanguage, usize)> = Vec::new();
    for frame in frames {
        if frame.language == StackLanguage::Generic {
            continue;
        }
        match counts
            .iter_mut()
            .find(|(language, _)| *language == frame.language)
        {
            Some((_, count)) => *count += 1,
            None => counts.push((frame.language, 1)),
        }
    }
    let mut best = None;
    let mut max = 0;
    for (language, count) in counts {
        if count > max {
            best = Some(language);
            max = count;
        }
    }
    best
}

fn language_label(language: StackLanguage) -> &'static str {
    match language {
        StackLanguage::Javascript => "JavaScript / Node.js",
        StackLanguage::Python => "Python",
        StackLanguage::Java => "Java / Kotlin",
        StackLanguage::Dotnet => ".NET",
        StackLanguage::Go => "Go",
        StackLanguage::Ruby => "Ruby",
        StackLanguage::Generic => "generic file:line",
    }
}

fn push_note(notes: &mut Vec<String>, note: String) {
    if !notes.contains(&note) {
        notes.push(note);
    }
}

fn finding_level(level: LogLevel) -> FindingLevel {
    if level == LogLevel::Fatal {
        FindingLevel::Fatal
    } else {
        FindingLevel::Error
    }
}

fn repeated_level(level: FindingLevel) -> LogLevel {
    match level {
        FindingLevel::Fatal | FindingLevel::Critical => LogLevel::Fatal,
        FindingLevel::Error => LogLevel::Error,
    }
}

fn add_file_reference(
    entries: &mut Vec<FileReference>,
    index: &mut HashMap<String, usize>,
    key: String,
    section_id: &str,
    reference: FileReference,
) {
    if let Some(existing) = index.get(&key).copied() {
        let entry = &mut entries[existing];
        entry.occurrences += 1;
        if !entry.section_ids.iter().any(|id| id == section_id) {
            entry.section_ids.push(section_id.to_string());
        }
    } else {
        index.insert(key, entries.len());
        entries.push(reference);
    }
}

/// Analyze log sections. The analysis timestamp is the current UTC time.
pub fn analyze_logs(sections: &[LogSection]) -> AnalysisResult {
    analyze_logs_at(sections, &js::now_iso8601())
}

/// Analyze log sections with an explicit analysis timestamp (used by tests).
pub fn analyze_logs_at(sections: &[LogSection], analyzed_at: &str) -> AnalysisResult {
    let signature = js::signature_for_sections(sections);
    let mut errors: Vec<ErrorFinding> = Vec::new();
    let mut warnings: Vec<WarningFinding> = Vec::new();
    let mut frames: Vec<StackFrame> = Vec::new();
    let mut timestamps: Vec<TimestampFinding> = Vec::new();
    let mut related: Vec<RelatedEntry> = Vec::new();
    let mut section_analyses: Vec<SectionAnalysis> = Vec::new();
    let mut file_entries: Vec<FileReference> = Vec::new();
    let mut file_index: HashMap<String, usize> = HashMap::new();
    let mut repeated_entries: Vec<RepeatedGroup> = Vec::new();
    let mut repeated_index: HashMap<String, usize> = HashMap::new();
    let mut log_levels = LevelCounts::default();
    let mut notes: Vec<String> = Vec::new();
    let mut total_lines = 0;
    let mut total_bytes = 0;
    let mut truncated = false;
    let mut error_limit_hit = false;
    let mut warning_limit_hit = false;
    let mut primary_error_id: Option<String> = None;

    for section in sections {
        let all_lines = js::split_lines(&section.content);
        let lines = &all_lines[..all_lines.len().min(ANALYSIS_MAX_LINES)];
        let mut section_levels = LevelCounts::default();
        let mut frames_by_line: HashSet<usize> = HashSet::new();
        let mut error_lines: HashSet<usize> = HashSet::new();
        let mut section_errors: Vec<usize> = Vec::new();
        let mut section_warnings: Vec<usize> = Vec::new();
        let mut section_timestamp_count = 0;
        let mut section_frame_count = 0;
        let mut section_error_count = 0;
        let mut section_warning_count = 0;

        if all_lines.len() > lines.len() {
            truncated = true;
            push_note(
                &mut notes,
                format!(
                    "“{}” is longer than {} lines; analysis used the first {} lines. The original log is preserved.",
                    section.name,
                    js::to_locale_string(ANALYSIS_MAX_LINES),
                    js::to_locale_string(ANALYSIS_MAX_LINES)
                ),
            );
        }

        for (line_index, raw) in lines.iter().enumerate() {
            if js::trim(raw).is_empty() {
                continue;
            }
            let level = detect_level(raw);
            let timestamp = detect_timestamp(raw);
            let frame = parse_frame(raw);

            log_levels.increment(level);
            section_levels.increment(level);

            if let Some(timestamp) = &timestamp {
                section_timestamp_count += 1;
                if timestamps.len() < MAX_TIMESTAMPS {
                    timestamps.push(TimestampFinding {
                        id: format!("{}:t:{}", section.id, line_index + 1),
                        section_id: section.id.clone(),
                        line: line_index + 1,
                        value: timestamp.value.clone(),
                        format: timestamp.format,
                    });
                }
            }

            if let Some(parsed) = frame {
                frames_by_line.insert(line_index);
                section_frame_count += 1;
                if frames.len() < ANALYSIS_MAX_FRAMES {
                    frames.push(StackFrame {
                        id: format!("{}:f:{}:{}", section.id, line_index + 1, frames.len()),
                        section_id: section.id.clone(),
                        line: line_index + 1,
                        raw: js::trim(raw).to_string(),
                        function_name: parsed.function_name.clone(),
                        file: parsed.file.clone(),
                        line_number: parsed.line_number,
                        column: parsed.column,
                        language: parsed.language,
                    });
                    if let Some(file) = &parsed.file {
                        let key = format!(
                            "{}:{}:{}",
                            file,
                            parsed
                                .line_number
                                .map(|v| v.to_string())
                                .unwrap_or_default(),
                            parsed.column.map(|v| v.to_string()).unwrap_or_default()
                        );
                        add_file_reference(
                            &mut file_entries,
                            &mut file_index,
                            key,
                            &section.id,
                            FileReference {
                                path: file.clone(),
                                line: parsed.line_number,
                                column: parsed.column,
                                occurrences: 1,
                                section_ids: vec![section.id.clone()],
                                source: FileReferenceSource::StackFrame,
                            },
                        );
                    }
                }
                continue;
            }

            let exception_type = find_exception_type(raw);
            if is_error_line(raw, level, None) {
                error_lines.insert(line_index);
                section_error_count += 1;
                section_errors.push(line_index);
                if errors.len() < ANALYSIS_MAX_ERRORS {
                    let id = format!("{}:e:{}", section.id, line_index + 1);
                    errors.push(ErrorFinding {
                        id: id.clone(),
                        section_id: section.id.clone(),
                        section_name: section.name.clone(),
                        line: line_index + 1,
                        level: finding_level(level),
                        message: clean_message(raw, exception_type.as_deref()),
                        raw: js::trim(raw).to_string(),
                        exception_type,
                        timestamp: timestamp.as_ref().map(|value| value.value.clone()),
                        stack: None,
                        frame_count: 0,
                    });
                    if primary_error_id.is_none() {
                        primary_error_id = Some(id);
                    }
                } else {
                    truncated = true;
                    error_limit_hit = true;
                }
            } else if level == LogLevel::Warn || WARNING_WORD_RE.is_match(raw) {
                section_warning_count += 1;
                section_warnings.push(line_index);
                if warnings.len() < ANALYSIS_MAX_WARNINGS {
                    warnings.push(WarningFinding {
                        id: format!("{}:w:{}", section.id, line_index + 1),
                        section_id: section.id.clone(),
                        section_name: section.name.clone(),
                        line: line_index + 1,
                        message: clean_message(raw, None),
                        raw: js::trim(raw).to_string(),
                        timestamp: timestamp.as_ref().map(|value| value.value.clone()),
                    });
                } else {
                    truncated = true;
                    warning_limit_hit = true;
                }
            }
        }

        // Associate stack blocks with the errors in this section.
        let section_error_findings: Vec<usize> = errors
            .iter()
            .enumerate()
            .filter(|(_, error)| error.section_id == section.id)
            .map(|(index, _)| index)
            .collect();
        let line_scan = if section_error_findings.is_empty() {
            Vec::new()
        } else {
            scan_lines(lines)
        };
        for &finding in &section_error_findings {
            let index = errors[finding].line - 1;
            let (stack, frame_count) =
                extract_stack(lines, &line_scan, index, &frames_by_line, &error_lines);
            errors[finding].stack = if stack.contains('\n') || frames_by_line.contains(&(index + 1))
            {
                Some(stack)
            } else {
                None
            };
            errors[finding].frame_count = frame_count;
        }

        // Repeated errors are grouped by a normalized message, never by guessed causes.
        for &finding in &section_error_findings {
            let error = &errors[finding];
            let key = format!(
                "{}::{}",
                error.exception_type.as_deref().unwrap_or("error"),
                normalize_repeated_message(&error.message)
            );
            if let Some(existing) = repeated_index.get(&key).copied() {
                let entry = &mut repeated_entries[existing];
                entry.count += 1;
                entry.occurrences.push(RepeatedOccurrence {
                    section_id: section.id.clone(),
                    line: error.line,
                });
            } else {
                repeated_index.insert(key.clone(), repeated_entries.len());
                repeated_entries.push(RepeatedGroup {
                    key,
                    message: error.message.clone(),
                    exception_type: error.exception_type.clone(),
                    level: repeated_level(error.level),
                    count: 1,
                    occurrences: vec![RepeatedOccurrence {
                        section_id: section.id.clone(),
                        line: error.line,
                    }],
                });
            }
        }

        // Related context lines: nearby entries that are not themselves findings.
        let finding_lines: HashSet<usize> = section_errors
            .iter()
            .chain(section_warnings.iter())
            .copied()
            .collect();
        'outer: for error_index in section_errors.iter().take(MAX_RELATED_ERRORS) {
            for offset in [-2i64, -1, 1, 2] {
                let index = *error_index as i64 + offset;
                if index < 0 || index >= lines.len() as i64 {
                    continue;
                }
                let index = index as usize;
                if finding_lines.contains(&index) || frames_by_line.contains(&index) {
                    continue;
                }
                let text = js::trim(lines[index]);
                if text.is_empty() || js::utf16_len(text) < 4 {
                    continue;
                }
                if related
                    .iter()
                    .any(|entry| entry.section_id == section.id && entry.line == index + 1)
                {
                    continue;
                }
                if related.len() >= ANALYSIS_MAX_RELATED {
                    break 'outer;
                }
                related.push(RelatedEntry {
                    section_id: section.id.clone(),
                    line: index + 1,
                    text: js::truncate(text, 300),
                    level: detect_level(lines[index]),
                    relation: if offset < 0 {
                        RelatedRelation::Before
                    } else {
                        RelatedRelation::After
                    },
                });
            }
        }

        // File references mentioned outside stack frames.
        let resolver = js::PositionResolver::new(&section.content);
        for matched in FILE_TEXT_RE.captures_iter(&section.content) {
            if file_entries.len() >= MAX_FILE_REFERENCES {
                truncated = true;
                break;
            }
            let (line_number, _) = resolver.position(matched.start());
            if frames_by_line.contains(&(line_number - 1)) {
                continue;
            }
            let raw_path = group(&matched, 1).unwrap_or("");
            let path = js::trim(raw_path.trim_start_matches(['"', '\'', '`', '(', '=']));
            if path.is_empty() || js::utf16_len(path) > 300 {
                continue;
            }
            let lowercase = path.to_ascii_lowercase();
            if lowercase.starts_with("http://") || lowercase.starts_with("https://") {
                continue;
            }
            let referenced_line = group(&matched, 2).and_then(|value| value.parse::<usize>().ok());
            let column = group(&matched, 3).and_then(|value| value.parse::<usize>().ok());
            let key = format!(
                "{}:{}:{}",
                path,
                referenced_line.map(|v| v.to_string()).unwrap_or_default(),
                column.map(|v| v.to_string()).unwrap_or_default()
            );
            add_file_reference(
                &mut file_entries,
                &mut file_index,
                key,
                &section.id,
                FileReference {
                    path: path.to_string(),
                    line: referenced_line,
                    column,
                    occurrences: 1,
                    section_ids: vec![section.id.clone()],
                    source: FileReferenceSource::LogText,
                },
            );
        }

        let section_frame_total = frames
            .iter()
            .filter(|frame| frame.section_id == section.id)
            .count();
        let primary_section_error = section_error_findings.first().map(|index| &errors[*index]);
        section_analyses.push(SectionAnalysis {
            section_id: section.id.clone(),
            name: section.name.clone(),
            line_count: lines.len(),
            bytes: section.bytes,
            error_count: section_error_count,
            warning_count: section_warning_count,
            timestamp_count: section_timestamp_count,
            frame_count: section_frame_count,
            levels: section_levels,
            primary_error: primary_section_error.map(|error| error.message.clone()),
            exception_type: primary_section_error.and_then(|error| error.exception_type.clone()),
            stack_trace: primary_section_error.and_then(|error| error.stack.clone()),
        });

        total_lines += lines.len();
        total_bytes += section.bytes;

        if section_frame_total == 0 && !section_error_findings.is_empty() {
            push_note(
                &mut notes,
                format!(
                    "“{}” contains error lines but no recognizable stack frames.",
                    section.name
                ),
            );
        }
    }

    if error_limit_hit {
        truncated = true;
        push_note(
            &mut notes,
            format!("Only the first {ANALYSIS_MAX_ERRORS} errors were included in the analysis."),
        );
    }
    if warning_limit_hit {
        push_note(
            &mut notes,
            format!(
                "Only the first {ANALYSIS_MAX_WARNINGS} warnings were included in the analysis."
            ),
        );
    }

    // Prefer the first fatal error as the primary finding, otherwise the first error.
    if let Some(fatal) = errors
        .iter()
        .find(|error| error.level == FindingLevel::Fatal)
    {
        primary_error_id = Some(fatal.id.clone());
    }
    let primary_error = primary_error_id
        .as_ref()
        .and_then(|id| errors.iter().find(|error| &error.id == id));

    let mut repeated: Vec<RepeatedGroup> = repeated_entries
        .into_iter()
        .filter(|group| group.count > 1)
        .collect();
    repeated.sort_by(|a, b| {
        b.count
            .cmp(&a.count)
            .then_with(|| js::locale_compare(&a.message, &b.message))
    });
    repeated.truncate(ANALYSIS_MAX_REPEATED);

    file_entries.sort_by(|a, b| {
        b.occurrences
            .cmp(&a.occurrences)
            .then_with(|| js::locale_compare(&a.path, &b.path))
    });
    file_entries.truncate(MAX_FILE_REFERENCES);

    if sections.is_empty() {
        push_note(
            &mut notes,
            "Add at least one log section to analyze.".to_string(),
        );
    } else if errors.is_empty() {
        push_note(
            &mut notes,
            "No error-level lines were detected in the supplied logs.".to_string(),
        );
    }

    if let Some(language) = infer_language(&frames) {
        push_note(
            &mut notes,
            format!(
                "Stack frames most closely match the {} format.",
                language_label(language)
            ),
        );
    }

    let stack_trace = primary_error
        .and_then(|error| error.stack.clone())
        .unwrap_or_default();
    let exception_type = primary_error
        .and_then(|error| error.exception_type.clone())
        .or_else(|| errors.iter().find_map(|error| error.exception_type.clone()));

    AnalysisResult {
        version: 1,
        analyzed_at: analyzed_at.to_string(),
        signature,
        total_lines,
        total_bytes,
        sections: section_analyses,
        errors,
        warnings,
        frames,
        files: file_entries,
        timestamps,
        repeated,
        related,
        primary_error_id,
        stack_trace: Some(stack_trace),
        exception_type,
        log_levels,
        truncated,
        notes,
    }
}

/// `formatStackTrace` from `lib/analysis.ts`.
pub fn format_stack_trace(frames: &[StackFrame]) -> String {
    frames
        .iter()
        .map(|frame| frame.raw.as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

/// `summarizeAnalysis` from `lib/analysis.ts`.
pub fn summarize_analysis(analysis: &AnalysisResult) -> String {
    if analysis.errors.is_empty() {
        return format!(
            "No error-level lines were detected across {} lines.",
            analysis.total_lines
        );
    }
    let primary = analysis
        .primary_error_id
        .as_ref()
        .and_then(|id| analysis.errors.iter().find(|error| &error.id == id));
    let message = primary
        .map(|error| js::truncate(js::first_line(&error.message), 120))
        .unwrap_or_else(|| "an error".to_string());
    let repeated = analysis.repeated.first();
    let mut parts: Vec<String> = vec![format!(
        "{} error{} across {} lines",
        analysis.errors.len(),
        if analysis.errors.len() == 1 { "" } else { "s" },
        analysis.total_lines
    )];
    if primary.is_some() {
        parts.push(format!("primary: {message}"));
    }
    if let Some(repeated) = repeated {
        parts.push(format!(
            "most repeated: {} ({}×)",
            js::truncate(&repeated.message, 80),
            repeated.count
        ));
    }
    if !analysis.frames.is_empty() {
        parts.push(format!("{} stack frames", analysis.frames.len()));
    }
    format!("{}.", parts.join(" · "))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::LogSource;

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

    const MIXED: &str = "2026-11-24T09:41:15.441Z ERROR [api] POST /v1/orders failed\nTypeError: Cannot read properties of undefined (reading 'total')\n    at calculateTotal (src/orders/pricing.ts:84:19)\n    at async createOrder (src/orders/service.ts:142:11)\n2026-11-24T09:41:15.901Z WARN [retry] upstream payment gateway slow (attempt 1/3)";

    #[test]
    fn detects_errors_frames_warnings_and_timestamps() {
        let result = analyze_logs_at(&[section("sec-1", MIXED)], "2026-01-01T00:00:00.000Z");
        assert!(!result.errors.is_empty());
        assert!(!result.frames.is_empty());
        assert!(!result.warnings.is_empty());
        assert!(!result.timestamps.is_empty());
    }

    #[test]
    fn preserves_section_line_count() {
        let result = analyze_logs_at(&[section("sec-1", MIXED)], "2026-01-01T00:00:00.000Z");
        let analyzed = result
            .sections
            .iter()
            .find(|s| s.section_id == "sec-1")
            .unwrap();
        assert_eq!(analyzed.line_count, MIXED.split('\n').count());
    }

    #[test]
    fn returns_an_empty_result_for_empty_input() {
        let result = analyze_logs_at(&[], "2026-01-01T00:00:00.000Z");
        assert!(result.errors.is_empty());
        assert!(result.warnings.is_empty());
        assert!(result.frames.is_empty());
        assert_eq!(result.total_lines, 0);
        assert_eq!(result.version, 1);
        assert_eq!(result.stack_trace.as_deref(), Some(""));
        assert!(result.primary_error_id.is_none());
        assert!(result
            .notes
            .iter()
            .any(|note| note.contains("Add at least one log section")));
    }

    #[test]
    fn parses_javascript_frames() {
        let frame = parse_frame("    at calculateTotal (src/orders/pricing.ts:84:19)").unwrap();
        assert_eq!(frame.language, StackLanguage::Javascript);
        assert_eq!(frame.file.as_deref(), Some("src/orders/pricing.ts"));
        assert_eq!(frame.line_number, Some(84));
        assert_eq!(frame.column, Some(19));
        assert_eq!(frame.function_name.as_deref(), Some("calculateTotal"));
    }

    #[test]
    fn parses_python_frames() {
        let frame = parse_frame(r#"  File "/app/main.py", line 12, in handler"#).unwrap();
        assert_eq!(frame.language, StackLanguage::Python);
        assert_eq!(frame.file.as_deref(), Some("/app/main.py"));
        assert_eq!(frame.line_number, Some(12));
        assert_eq!(frame.function_name.as_deref(), Some("handler"));
    }

    #[test]
    fn parses_java_dotnet_go_and_ruby_frames() {
        let java = parse_frame("\tat com.example.Service.run(Service.java:42)").unwrap();
        assert_eq!(java.language, StackLanguage::Java);
        assert_eq!(java.file.as_deref(), Some("Service.java"));

        let dotnet = parse_frame("   at Foo.Bar() in C:\\src\\Foo.cs:line 42").unwrap();
        assert_eq!(dotnet.language, StackLanguage::Dotnet);
        assert_eq!(dotnet.line_number, Some(42));

        let go = parse_frame("\t/home/me/main.go:12 +0x1d").unwrap();
        assert_eq!(go.language, StackLanguage::Go);
        assert_eq!(go.file.as_deref(), Some("/home/me/main.go"));

        let ruby = parse_frame("\tfrom app.rb:12:in `foo'").unwrap();
        assert_eq!(ruby.language, StackLanguage::Ruby);
        assert_eq!(ruby.function_name.as_deref(), Some("foo"));
    }

    #[test]
    fn groups_repeated_errors_by_normalized_message() {
        let content = "ERROR boom id 123e4567-e89b-12d3-a456-426614174000 at 0xdeadbeef after 42ms\nERROR boom id 999e4567-e89b-12d3-a456-426614174999 at 0xcafe after 7ms";
        let result = analyze_logs_at(&[section("s", content)], "2026-01-01T00:00:00.000Z");
        assert_eq!(result.repeated.len(), 1);
        assert_eq!(result.repeated[0].count, 2);
    }

    #[test]
    fn normalizes_messages_like_typescript() {
        assert_eq!(
            normalize_repeated_message("Failed  id=123e4567-e89b-12d3-a456-426614174000"),
            "failed id=<uuid>"
        );
        assert_eq!(
            normalize_repeated_message("took 120ms at 0xFF"),
            "took <n> at <hex>"
        );
        assert_eq!(
            normalize_repeated_message("value 'abc def' ok"),
            "value <str> ok"
        );
    }

    #[test]
    fn extracts_file_references_outside_frames() {
        let content = "see src/app/main.ts:12:4 and ./lib/util.py and https://example.com/x.ts";
        let result = analyze_logs_at(&[section("s", content)], "2026-01-01T00:00:00.000Z");
        let paths: Vec<&str> = result.files.iter().map(|file| file.path.as_str()).collect();
        assert!(paths.contains(&"src/app/main.ts"));
        assert!(paths.contains(&"./lib/util.py"));
        assert!(!paths.iter().any(|path| path.starts_with("https")));
        let main = result
            .files
            .iter()
            .find(|file| file.path == "src/app/main.ts")
            .unwrap();
        assert_eq!(main.line, Some(12));
        assert_eq!(main.column, Some(4));
        assert_eq!(main.source, FileReferenceSource::LogText);
    }

    #[test]
    fn prefers_the_first_fatal_error_as_primary() {
        let content = "ERROR first\nFATAL second\nERROR third";
        let result = analyze_logs_at(&[section("s", content)], "2026-01-01T00:00:00.000Z");
        assert_eq!(result.errors[0].level, FindingLevel::Error);
        assert_eq!(result.errors[1].level, FindingLevel::Fatal);
        assert_eq!(
            result.primary_error_id.as_deref(),
            Some(result.errors[1].id.as_str())
        );
        assert_eq!(result.exception_type, None);
    }

    #[test]
    fn caps_frames_and_file_references() {
        let content = (0..1_005)
            .map(|index| format!("    at fn{index} (src/generated/f{index}.ts:{index}:1)"))
            .collect::<Vec<_>>()
            .join("\n");
        let result = analyze_logs_at(&[section("s", &content)], "2026-01-01T00:00:00.000Z");
        assert_eq!(result.frames.len(), ANALYSIS_MAX_FRAMES);
        assert_eq!(result.files.len(), MAX_FILE_REFERENCES);
        // The file-text scan checks the unique-file cap before skipping frame
        // lines, so it flags truncation even though all matches are on frames.
        // This mirrors the TypeScript implementation exactly.
        assert!(result.truncated);
    }

    #[test]
    fn caps_extracted_stack_text_at_twenty_thousand_units() {
        let directory = "segment/".repeat(10);
        let frames = (0..600)
            .map(|index| {
                format!(
                    "    at function{index} (src/{directory}module{index}/component{index}.ts:{index}:2)"
                )
            })
            .collect::<Vec<_>>()
            .join("\n");
        let content = format!("TypeError: deep stack\n{frames}");
        let result = analyze_logs_at(&[section("s", &content)], "2026-01-01T00:00:00.000Z");
        let stack = result.errors[0].stack.as_deref().expect("stack extracted");
        assert_eq!(js::utf16_len(stack), MAX_STACK_CHARS);
    }

    #[test]
    fn signatures_are_stable_and_content_sensitive() {
        let a = analyze_logs_at(&[section("s", "one")], "2026-01-01T00:00:00.000Z");
        let b = analyze_logs_at(&[section("s", "one")], "2026-01-01T00:00:00.000Z");
        let c = analyze_logs_at(&[section("s", "two")], "2026-01-01T00:00:00.000Z");
        assert_eq!(a.signature, b.signature);
        assert_ne!(a.signature, c.signature);
    }
}
