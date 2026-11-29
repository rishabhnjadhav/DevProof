import type {
  LogSection,
  RedactionDecision,
  RedactionResult,
  RedactionSummary,
  SanitizedSection,
  SecretMatch,
} from "./types";

export function isRedacted(match: SecretMatch, decisions: Record<string, RedactionDecision>): boolean {
  return decisions[match.id] !== "keep";
}

export function effectiveMatches(
  matches: SecretMatch[],
  decisions: Record<string, RedactionDecision>,
): { redacted: SecretMatch[]; kept: SecretMatch[] } {
  const redacted: SecretMatch[] = [];
  const kept: SecretMatch[] = [];
  for (const match of matches) {
    if (isRedacted(match, decisions)) redacted.push(match);
    else kept.push(match);
  }
  return { redacted, kept };
}

export function redactText(
  text: string,
  matches: SecretMatch[],
  decisions: Record<string, RedactionDecision>,
): { content: string; redactions: number; placeholders: Map<string, number> } {
  const placeholders = new Map<string, number>();
  const applicable = matches
    .filter((match) => isRedacted(match, decisions))
    .sort((a, b) => a.start - b.start || b.end - a.end);

  if (applicable.length === 0) {
    return { content: text, redactions: 0, placeholders };
  }

  let cursor = 0;
  let output = "";
  let redactions = 0;
  let lastEnd = -1;

  for (const match of applicable) {
    if (match.start < cursor || match.start < lastEnd) continue;
    if (match.start < 0 || match.end > text.length || match.end <= match.start) continue;
    output += text.slice(cursor, match.start);
    output += match.placeholder;
    cursor = match.end;
    lastEnd = match.end;
    redactions += 1;
    placeholders.set(match.placeholder, (placeholders.get(match.placeholder) ?? 0) + 1);
  }

  output += text.slice(cursor);
  return { content: output, redactions, placeholders };
}

export function redactSections(
  sections: LogSection[],
  matches: SecretMatch[],
  decisions: Record<string, RedactionDecision>,
): RedactionResult {
  const bySection = new Map<string, SecretMatch[]>();
  for (const match of matches) {
    const list = bySection.get(match.sectionId) ?? [];
    list.push(match);
    bySection.set(match.sectionId, list);
  }

  const sanitizedSections: SanitizedSection[] = [];
  const byCategory: Record<string, number> = {};
  const placeholderCounts = new Map<string, number>();
  let redacted = 0;

  for (const section of sections) {
    const sectionMatches = bySection.get(section.id) ?? [];
    const result = redactText(section.content, sectionMatches, decisions);
    sanitizedSections.push({
      sectionId: section.id,
      name: section.name,
      content: result.content,
      redactions: result.redactions,
    });
    redacted += result.redactions;
    for (const match of sectionMatches) {
      if (!isRedacted(match, decisions)) continue;
      byCategory[match.category] = (byCategory[match.category] ?? 0) + 1;
    }
    for (const [placeholder, count] of result.placeholders) {
      placeholderCounts.set(placeholder, (placeholderCounts.get(placeholder) ?? 0) + count);
    }
  }

  const summary: RedactionSummary = {
    detected: matches.length,
    redacted,
    kept: matches.length - redacted,
    byCategory,
    placeholders: [...placeholderCounts.entries()]
      .map(([placeholder, count]) => ({ placeholder, count }))
      .sort((a, b) => b.count - a.count || a.placeholder.localeCompare(b.placeholder)),
  };

  return {
    sections: sanitizedSections,
    summary,
    sanitizedText: sanitizedSections
      .map((section) => `# ${section.name}\n${section.content}`)
      .join("\n\n"),
  };
}

export function countDecisions(
  matches: SecretMatch[],
  decisions: Record<string, RedactionDecision>,
): { redacted: number; kept: number } {
  let redacted = 0;
  let kept = 0;
  for (const match of matches) {
    if (isRedacted(match, decisions)) redacted += 1;
    else kept += 1;
  }
  return { redacted, kept };
}
