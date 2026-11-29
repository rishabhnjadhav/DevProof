import { LIMITS } from "./constants";
import type {
  AnalysisResult,
  ErrorFinding,
  FileReference,
  LogLevel,
  LogSection,
  RelatedEntry,
  RepeatedGroup,
  SectionAnalysis,
  StackFrame,
  TimestampFinding,
  WarningFinding,
} from "./types";
import { createPositionResolver, firstLine, signatureForSections, truncate } from "./utils";

const LEVEL_RE =
  /(?:^|[\s[\](){}:;,!-])(FATAL|CRITICAL|ERROR|ERR|WARN|WARNING|INFO|NOTICE|DEBUG|TRACE)(?=$|[\s\](){}:;,!-])/i;

const LEVEL_MAP: Record<string, LogLevel> = {
  fatal: "fatal",
  critical: "fatal",
  error: "error",
  err: "error",
  warn: "warn",
  warning: "warn",
  info: "info",
  notice: "info",
  debug: "debug",
  trace: "trace",
};

const TIMESTAMP_PATTERNS: { regex: RegExp; format: TimestampFinding["format"]; group?: number }[] = [
  {
    regex: /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?\b/,
    format: "iso",
  },
  { regex: /\[(\d{4}-\d{2}-\d{2}[^\]]{0,40})\]/, format: "bracketed", group: 1 },
  { regex: /\b[A-Z][a-z]{2}\s{1,2}\d{1,2}\s\d{2}:\d{2}:\d{2}\b/, format: "syslog" },
  { regex: /\b\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?\b/, format: "date-time" },
  { regex: /\b\d{2}:\d{2}:\d{2}(?:[.,]\d{1,6})?\b/, format: "time" },
];

const EXCEPTION_RE =
  /\b((?:[a-z_][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error)|(?:[a-z_][\w$]*\.)+[A-Z][\w$]*(?:Exception|Error))\b/;
const BARE_ERROR_RE = /\bError\b(?=\s*[:[])/;
const ERROR_MARKER_RE =
  /(?:^|[\s:[])(?:Uncaught|Unhandled|Caused by:|panic:|fatal error|segmentation fault|core dumped|npm ERR!|BUILD FAILED|BUILD ERROR|FAILED\b|FAIL\b|Traceback \(most recent call last\):)/i;
const HTTP_ERROR_RE =
  /\b(?:HTTP\/\d(?:\.\d)?\s+|status(?:Code)?\s*[:=]?\s*|response\s+)(5\d{2})\b|\b(?:500|501|502|503|504|507|508)\s+(?:Internal Server Error|Not Implemented|Bad Gateway|Service Unavailable|Gateway Timeout|Insufficient Storage|Loop Detected)\b/i;
const STACK_HEADER_RE =
  /^\s*(?:Traceback \(most recent call last\):|Caused by:|Uncaught|Unhandled|Suppressed:|The above exception|\.\.\.\s+\d+\s+more)/;
const PYTHON_FILE_RE = /^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+?))?\s*$/;
const JS_FRAME_RE = /^\s*at\s+(?:(?:async\s+)?(.+?)\s+\((.*?)\)|(.+?))\s*$/;
const JAVA_FRAME_RE = /^\s*at\s+([\w.$<>]+)\(([^():]+)(?::(\d+))?\)\s*$/;
const DOTNET_FRAME_RE =
  /^\s*at\s+([\w.<>+`]+)\(([^)]*)\)(?:\s+in\s+(.+?):line\s+(\d+))?\s*$/;
const GO_FRAME_RE = /^\s+([\w./\\-]+\.go):(\d+)(?:\s+\+0x[0-9a-f]+)?\s*$/i;
const RUBY_FRAME_RE = /^\s*(.+?):(\d+):in\s+[`'](.+)'\s*$/;
const GENERIC_FRAME_RE = /^\s*(?:at\s+)?([\w./\\-]+\.[A-Za-z][A-Za-z0-9]{0,11}):(\d+)(?::(\d+))?\s*$/;

const FILE_EXTENSIONS =
  "ts|tsx|js|jsx|mjs|cjs|py|pyi|java|kt|kts|cs|go|rb|rs|php|swift|c|cc|cpp|cxx|h|hpp|sql|json|jsonc|ya?ml|toml|ini|conf|env|log|txt|md|html|css|scss|sh|bash|zsh|ps1|bat|cmd|gradle|xml|proto|graphql|gql|vue|svelte|astro";
const FILE_TEXT_RE = new RegExp(
  `(?:^|[\\s("'\`=])((?:(?:[A-Za-z]:[\\\\/]|\\.{1,2}[\\\\/]|/)?(?:[\\w.@+-]+[\\\\/])+[\\w.@+-]+\\.(?:${FILE_EXTENSIONS}))|(?:[\\w.@+-]+\\.(?:${FILE_EXTENSIONS})))(?::(\\d+))?(?::(\\d+))?`,
  "g",
);

interface ParsedFrame {
  functionName?: string;
  file?: string;
  lineNumber?: number;
  column?: number;
  language: StackFrame["language"];
}

function detectLevel(line: string): LogLevel {
  const match = LEVEL_RE.exec(line);
  if (!match) return "unknown";
  return LEVEL_MAP[match[1].toLowerCase()] ?? "unknown";
}

function detectTimestamp(line: string): { value: string; format: TimestampFinding["format"] } | null {
  let best: { index: number; value: string; format: TimestampFinding["format"] } | null = null;
  for (const pattern of TIMESTAMP_PATTERNS) {
    const match = pattern.regex.exec(line);
    if (!match) continue;
    const value = pattern.group ? match[pattern.group] : match[0];
    if (!value) continue;
    if (!best || match.index < best.index) {
      best = { index: match.index, value, format: pattern.format };
    }
  }
  return best ? { value: best.value, format: best.format } : null;
}

function parseFrame(line: string): ParsedFrame | null {
  if (!line.trim() || line.trim().length > 2_000) return null;

  const python = PYTHON_FILE_RE.exec(line);
  if (python) {
    return {
      file: python[1],
      lineNumber: Number(python[2]),
      functionName: python[3]?.trim() || undefined,
      language: "python",
    };
  }

  if (/^\s*at\s+/.test(line)) {
    const js = JS_FRAME_RE.exec(line);
    if (js) {
      const functionName = js[1]?.trim();
      const location = (js[2] ?? js[3] ?? "").trim().replace(/^async\s+/, "");
      const loc = /^(.+):(\d+):(\d+)$/.exec(location);
      if (loc && !/\s/.test(loc[1])) {
        return {
          functionName: functionName?.replace(/^async\s+/, ""),
          file: loc[1].replace(/^file:\/\//, ""),
          lineNumber: Number(loc[2]),
          column: Number(loc[3]),
          language: "javascript",
        };
      }
      if (functionName && location) {
        const simple = /^([^()]+):(\d+):(\d+)$/.exec(location);
        if (simple) {
          return {
            functionName,
            file: simple[1].replace(/^file:\/\//, ""),
            lineNumber: Number(simple[2]),
            column: Number(simple[3]),
            language: "javascript",
          };
        }
      }
    }

    const java = JAVA_FRAME_RE.exec(line);
    if (java) {
      return {
        functionName: java[1],
        file: java[2],
        lineNumber: java[3] ? Number(java[3]) : undefined,
        language: "java",
      };
    }

    const dotnet = DOTNET_FRAME_RE.exec(line);
    if (dotnet && (dotnet[3] || /\.[A-Za-z]{2,}\([^)]*\)/.test(line))) {
      return {
        functionName: dotnet[1],
        file: dotnet[3],
        lineNumber: dotnet[4] ? Number(dotnet[4]) : undefined,
        language: "dotnet",
      };
    }
  }

  const go = GO_FRAME_RE.exec(line);
  if (go) {
    return {
      file: go[1],
      lineNumber: Number(go[2]),
      language: "go",
    };
  }

  const ruby = RUBY_FRAME_RE.exec(line);
  if (ruby) {
    return {
      file: ruby[1].trim(),
      lineNumber: Number(ruby[2]),
      functionName: ruby[3].trim(),
      language: "ruby",
    };
  }

  // A bare file:line line is only a frame when indented or prefixed with "at".
  if (/^\s*at\s+/.test(line) || /^\s{2,}/.test(line)) {
    const generic = GENERIC_FRAME_RE.exec(line);
    if (generic) {
      return {
        file: generic[1],
        lineNumber: Number(generic[2]),
        column: generic[3] ? Number(generic[3]) : undefined,
        language: "generic",
      };
    }
  }

  return null;
}

function findExceptionType(raw: string): string | undefined {
  const qualified = EXCEPTION_RE.exec(raw);
  if (qualified) return qualified[1];
  const bare = BARE_ERROR_RE.exec(raw);
  if (bare) return "Error";
  if (/\bpanic:/.test(raw)) return "panic";
  return undefined;
}

function isErrorLine(raw: string, level: LogLevel, frame: ParsedFrame | null): boolean {
  if (frame) return false;
  if (level === "error" || level === "fatal") return true;
  if (/^\s*Traceback \(most recent call last\):\s*$/.test(raw)) return false;
  if (ERROR_MARKER_RE.test(raw)) return true;
  if (HTTP_ERROR_RE.test(raw)) return true;
  if (EXCEPTION_RE.test(raw) && /:\s*\S/.test(raw)) return true;
  return false;
}

function cleanMessage(raw: string, exceptionType?: string): string {
  let value = raw.trim();

  value = value
    .replace(/^\[?\d{4}-\d{2}-\d{2}[T ][^\s\]]+\]?\s*[-|:]?\s*/i, "")
    .replace(/^\[?[A-Z][a-z]{2}\s{1,2}\d{1,2}\s\d{2}:\d{2}:\d{2}\]?\s*[-|:]?\s*/, "")
    .replace(/^\[?\d{2}:\d{2}:\d{2}(?:[.,]\d+)?\]?\s*[-|:]?\s*/, "");

  value = value.replace(LEVEL_RE, " ").trim();
  value = value.replace(/^[-–—:|]\s*/, "");
  value = value.replace(/^(?:\[[^\]]{1,48}\]\s*){1,2}/, "");

  if (exceptionType) {
    const index = value.indexOf(exceptionType);
    if (index !== -1) {
      value = value.slice(index + exceptionType.length);
      value = value.replace(/^\s*[:\-–—]\s*/, "");
    }
  }

  value = value.replace(/^Caused by:\s*/i, "").trim();
  value = value.replace(/^["'`]|["'`]$/g, "").trim();

  return truncate(value || raw.trim(), 8_000);
}

function isIndentedContinuation(line: string): boolean {
  return /^\s{2,}\S/.test(line) && !LEVEL_RE.test(line) && !TIMESTAMP_PATTERNS[0].regex.test(line);
}

function extractStack(
  lines: string[],
  index: number,
  framesByLine: Map<number, ParsedFrame>,
  errorLines: Set<number>,
): string {
  let start = index;
  let steps = 0;
  while (start > 0 && steps < 200) {
    const previous = start - 1;
    const text = lines[previous];
    const isBlank = !text.trim();
    const isFrame = framesByLine.has(previous);
    const isHeader = STACK_HEADER_RE.test(text);
    const isContinuation = isIndentedContinuation(text);
    if (isFrame || isHeader || (isBlank && start - 2 >= 0 && framesByLine.has(start - 2))) {
      start = previous;
    } else if (isContinuation) {
      start = previous;
    } else {
      break;
    }
    steps += 1;
  }

  let end = index;
  steps = 0;
  while (end + 1 < lines.length && steps < 240) {
    const next = end + 1;
    const text = lines[next];
    const isBlank = !text.trim();
    const isFrame = framesByLine.has(next);
    const isHeader = STACK_HEADER_RE.test(text);
    const isContinuation = isIndentedContinuation(text);
    const isError = errorLines.has(next);
    if (isFrame || isHeader || isError || isContinuation) {
      end = next;
    } else if (isBlank && next + 1 < lines.length && framesByLine.has(next + 1)) {
      end = next;
    } else {
      break;
    }
    steps += 1;
  }

  return lines
    .slice(start, end + 1)
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .slice(0, 20_000);
}

function normalizeRepeatedMessage(message: string): string {
  return message
    .toLowerCase()
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<uuid>")
    .replace(/\b0x[0-9a-f]+\b/g, "<hex>")
    .replace(/\b\d+(?:\.\d+)?(?:ms|s|m|h|kb|mb|gb)?\b/g, "<n>")
    .replace(/(['"`])(?:\\.|(?!\1).){0,200}\1/g, "<str>")
    .replace(/\s+/g, " ")
    .trim();
}

function inferLanguage(frames: StackFrame[]): string | undefined {
  const counts = new Map<string, number>();
  for (const frame of frames) {
    if (frame.language === "generic") continue;
    counts.set(frame.language, (counts.get(frame.language) ?? 0) + 1);
  }
  let best: string | undefined;
  let max = 0;
  for (const [language, count] of counts) {
    if (count > max) {
      best = language;
      max = count;
    }
  }
  return best;
}

export function analyzeLogs(sections: LogSection[]): AnalysisResult {
  const analyzedAt = new Date().toISOString();
  const signature = signatureForSections(sections);
  const errors: ErrorFinding[] = [];
  const warnings: WarningFinding[] = [];
  const frames: StackFrame[] = [];
  const timestamps: TimestampFinding[] = [];
  const related: RelatedEntry[] = [];
  const sectionAnalyses: SectionAnalysis[] = [];
  const fileMap = new Map<string, FileReference>();
  const repeatedMap = new Map<string, RepeatedGroup>();
  const logLevels = emptyLevels();
  const notes: string[] = [];
  let totalLines = 0;
  let totalBytes = 0;
  let truncated = false;
  let errorLimitHit = false;
  let warningLimitHit = false;
  let primaryErrorId: string | undefined;

  for (const section of sections) {
    const allLines = section.content.length ? section.content.split(/\r?\n/) : [];
    const lines = allLines.slice(0, LIMITS.analysisMaxLines);
    const sectionLevels = emptyLevels();
    const framesByLine = new Map<number, ParsedFrame>();
    const errorLines = new Set<number>();
    const sectionErrors: number[] = [];
    const sectionWarnings: number[] = [];
    let sectionTimestampCount = 0;
    let sectionFrameCount = 0;
    let sectionErrorCount = 0;
    let sectionWarningCount = 0;

    if (allLines.length > lines.length) {
      truncated = true;
      notes.push(
        `“${section.name}” is longer than ${LIMITS.analysisMaxLines.toLocaleString("en-US")} lines; analysis used the first ${LIMITS.analysisMaxLines.toLocaleString("en-US")} lines. The original log is preserved.`,
      );
    }

    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      if (!raw.trim()) continue;
      const level = detectLevel(raw);
      const timestamp = detectTimestamp(raw);
      const frame = parseFrame(raw);

      logLevels[level] += 1;
      sectionLevels[level] += 1;

      if (timestamp) {
        sectionTimestampCount += 1;
        if (timestamps.length < 500) {
          timestamps.push({
            id: `${section.id}:t:${i + 1}`,
            sectionId: section.id,
            line: i + 1,
            value: timestamp.value,
            format: timestamp.format,
          });
        }
      }

      if (frame) {
        framesByLine.set(i, frame);
        sectionFrameCount += 1;
        if (frames.length < LIMITS.analysisMaxFrames) {
          const parsedFrame: StackFrame = {
            id: `${section.id}:f:${i + 1}:${frames.length}`,
            sectionId: section.id,
            line: i + 1,
            raw: raw.trim(),
            functionName: frame.functionName,
            file: frame.file,
            lineNumber: frame.lineNumber,
            column: frame.column,
            language: frame.language,
          };
          frames.push(parsedFrame);
          if (frame.file) {
            const key = `${frame.file}:${frame.lineNumber ?? ""}:${frame.column ?? ""}`;
            const existing = fileMap.get(key);
            if (existing) {
              existing.occurrences += 1;
              if (!existing.sectionIds.includes(section.id)) existing.sectionIds.push(section.id);
            } else {
              fileMap.set(key, {
                path: frame.file,
                line: frame.lineNumber,
                column: frame.column,
                occurrences: 1,
                sectionIds: [section.id],
                source: "stack-frame",
              });
            }
          }
        }
        continue;
      }

      const exceptionType = findExceptionType(raw);
      if (isErrorLine(raw, level, frame)) {
        errorLines.add(i);
        sectionErrorCount += 1;
        sectionErrors.push(i);
        if (errors.length < LIMITS.analysisMaxErrors) {
          const id = `${section.id}:e:${i + 1}`;
          errors.push({
            id,
            sectionId: section.id,
            sectionName: section.name,
            line: i + 1,
            level: level === "fatal" ? "fatal" : "error",
            message: cleanMessage(raw, exceptionType),
            raw: raw.trim(),
            exceptionType,
            timestamp: timestamp?.value,
            frameCount: 0,
          });
          if (!primaryErrorId) primaryErrorId = id;
        } else {
          truncated = true;
          errorLimitHit = true;
        }
      } else if (level === "warn" || /\bwarning\b/i.test(raw)) {
        sectionWarningCount += 1;
        sectionWarnings.push(i);
        if (warnings.length < LIMITS.analysisMaxWarnings) {
          warnings.push({
            id: `${section.id}:w:${i + 1}`,
            sectionId: section.id,
            sectionName: section.name,
            line: i + 1,
            message: cleanMessage(raw),
            raw: raw.trim(),
            timestamp: timestamp?.value,
          });
        } else {
          truncated = true;
          warningLimitHit = true;
        }
      }
    }

    // Associate stack blocks with the errors in this section.
    const sectionErrorFindings = errors.filter((error) => error.sectionId === section.id);
    for (const error of sectionErrorFindings) {
      const index = error.line - 1;
      const stack = extractStack(lines, index, framesByLine, errorLines);
      const frameCount = stack
        .split(/\r?\n/)
        .filter((stackLine) => stackLine.trim() && parseFrame(stackLine) !== null).length;
      error.stack = stack.includes("\n") || framesByLine.has(index + 1) ? stack : undefined;
      error.frameCount = frameCount;
    }

    // Repeated errors are grouped by a normalized message, never by guessed causes.
    for (const error of sectionErrorFindings) {
      const key = `${error.exceptionType ?? "error"}::${normalizeRepeatedMessage(error.message)}`;
      const existing = repeatedMap.get(key);
      if (existing) {
        existing.count += 1;
        existing.occurrences.push({ sectionId: section.id, line: error.line });
      } else {
        repeatedMap.set(key, {
          key,
          message: error.message,
          exceptionType: error.exceptionType,
          level: error.level === "critical" ? "fatal" : error.level,
          count: 1,
          occurrences: [{ sectionId: section.id, line: error.line }],
        });
      }
    }

    // Related context lines: nearby entries that are not themselves findings.
    const findingLines = new Set([...sectionErrors, ...sectionWarnings]);
    for (const errorIndex of sectionErrors.slice(0, 80)) {
      for (const offset of [-2, -1, 1, 2]) {
        const index = errorIndex + offset;
        if (index < 0 || index >= lines.length) continue;
        if (findingLines.has(index) || framesByLine.has(index)) continue;
        const text = lines[index].trim();
        if (!text || text.length < 4) continue;
        if (related.some((entry) => entry.sectionId === section.id && entry.line === index + 1)) continue;
        if (related.length >= LIMITS.analysisMaxRelated) break;
        related.push({
          sectionId: section.id,
          line: index + 1,
          text: truncate(text, 300),
          level: detectLevel(lines[index]),
          relation: offset < 0 ? "before" : "after",
        });
      }
    }

    // File references mentioned outside stack frames.
    FILE_TEXT_RE.lastIndex = 0;
    const positionAt = createPositionResolver(section.content);
    let fileMatch: RegExpExecArray | null;
    while ((fileMatch = FILE_TEXT_RE.exec(section.content)) !== null) {
      if (fileMap.size >= 300) {
        truncated = true;
        break;
      }
      const position = positionAt(fileMatch.index);
      if (framesByLine.has(position.line - 1)) continue;
      const path = fileMatch[1].replace(/^["'`(=]+/, "").trim();
      if (!path || path.length > 300) continue;
      if (/^https?:\/\//i.test(path)) continue;
      const lineNumber = fileMatch[2] ? Number(fileMatch[2]) : undefined;
      const column = fileMatch[3] ? Number(fileMatch[3]) : undefined;
      const key = `${path}:${lineNumber ?? ""}:${column ?? ""}`;
      const existing = fileMap.get(key);
      if (existing) {
        existing.occurrences += 1;
        if (!existing.sectionIds.includes(section.id)) existing.sectionIds.push(section.id);
      } else {
        fileMap.set(key, {
          path,
          line: lineNumber,
          column,
          occurrences: 1,
          sectionIds: [section.id],
          source: "log-text",
        });
      }
    }

    const sectionFrames = frames.filter((frame) => frame.sectionId === section.id);
    const primarySectionError = sectionErrorFindings[0];
    sectionAnalyses.push({
      sectionId: section.id,
      name: section.name,
      lineCount: lines.length,
      bytes: section.bytes,
      errorCount: sectionErrorCount,
      warningCount: sectionWarningCount,
      timestampCount: sectionTimestampCount,
      frameCount: sectionFrameCount,
      levels: sectionLevels,
      primaryError: primarySectionError?.message,
      exceptionType: primarySectionError?.exceptionType,
      stackTrace: primarySectionError?.stack,
    });

    totalLines += lines.length;
    totalBytes += section.bytes;

    if (sectionFrames.length === 0 && sectionErrorFindings.length > 0) {
      notes.push(`“${section.name}” contains error lines but no recognizable stack frames.`);
    }
  }

  if (errorLimitHit) {
    truncated = true;
    notes.push(`Only the first ${LIMITS.analysisMaxErrors} errors were included in the analysis.`);
  }
  if (warningLimitHit) {
    notes.push(`Only the first ${LIMITS.analysisMaxWarnings} warnings were included in the analysis.`);
  }

  // Prefer the first fatal error as the primary finding, otherwise the first error.
  const fatal = errors.find((error) => error.level === "fatal");
  if (fatal) primaryErrorId = fatal.id;
  const primaryError = errors.find((error) => error.id === primaryErrorId);

  const repeated = [...repeatedMap.values()]
    .filter((group) => group.count > 1)
    .sort((a, b) => b.count - a.count || a.message.localeCompare(b.message))
    .slice(0, LIMITS.analysisMaxRepeated);

  const files = [...fileMap.values()]
    .sort((a, b) => b.occurrences - a.occurrences || a.path.localeCompare(b.path))
    .slice(0, 300);

  if (sections.length === 0) {
    notes.push("Add at least one log section to analyze.");
  } else if (errors.length === 0) {
    notes.push("No error-level lines were detected in the supplied logs.");
  }

  const language = inferLanguage(frames);
  if (language) notes.push(`Stack frames most closely match the ${languageLabel(language)} format.`);

  return {
    version: 1,
    analyzedAt,
    signature,
    totalLines,
    totalBytes,
    sections: sectionAnalyses,
    errors,
    warnings,
    frames,
    files,
    timestamps,
    repeated,
    related,
    primaryErrorId,
    stackTrace: primaryError?.stack ?? "",
    exceptionType: primaryError?.exceptionType ?? errors.find((error) => error.exceptionType)?.exceptionType,
    logLevels,
    truncated,
    notes: [...new Set(notes)],
  };
}

function emptyLevels(): Record<LogLevel, number> {
  return { fatal: 0, error: 0, warn: 0, info: 0, debug: 0, trace: 0, unknown: 0 };
}

function languageLabel(language: string): string {
  const labels: Record<string, string> = {
    javascript: "JavaScript / Node.js",
    python: "Python",
    java: "Java / Kotlin",
    dotnet: ".NET",
    go: "Go",
    ruby: "Ruby",
    generic: "generic file:line",
  };
  return labels[language] ?? language;
}

export function formatStackTrace(frames: StackFrame[]): string {
  return frames.map((frame) => frame.raw).join("\n");
}

export function summarizeAnalysis(analysis: AnalysisResult): string {
  if (analysis.errors.length === 0) {
    return `No error-level lines were detected across ${analysis.totalLines} lines.`;
  }
  const primary = analysis.errors.find((error) => error.id === analysis.primaryErrorId);
  const message = primary ? truncate(firstLine(primary.message), 120) : "an error";
  const repeated = analysis.repeated[0];
  const parts = [
    `${analysis.errors.length} error${analysis.errors.length === 1 ? "" : "s"} across ${
      analysis.totalLines
    } lines`,
    primary ? `primary: ${message}` : "",
    repeated ? `most repeated: ${truncate(repeated.message, 80)} (${repeated.count}×)` : "",
    analysis.frames.length ? `${analysis.frames.length} stack frames` : "",
  ].filter(Boolean);
  return `${parts.join(" · ")}.`;
}

export { normalizeRepeatedMessage };
