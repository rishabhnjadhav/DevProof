import { describe, expect, it } from "vitest";
import { redactText, redactSections, isRedacted } from "@/lib/redact";
import type { SecretMatch, RedactionDecision, LogSection } from "@/lib/types";

const match: SecretMatch = {
  id: "sec-1:s:aws-access-key:5:21",
  patternId: "aws-access-key",
  patternName: "AWS access key ID",
  category: "cloud",
  severity: "high",
  sectionId: "sec-1",
  start: 5,
  end: 21,
  value: "AKIAIOSFODNN7EXAMPLE",
  line: 1,
  column: 5,
  masked: "AKIA••••••••7EXA",
  placeholder: "[REDACTED:AWS_ACCESS_KEY]",
  custom: false,
};

describe("redactText", () => {
  it("redacts matches by default", () => {
    const result = redactText("Key: AKIAIOSFODNN7EXAMPLE", [match], {});
    expect(result.content).toContain("[REDACTED:AWS_ACCESS_KEY]");
    expect(result.content).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(result.redactions).toBe(1);
  });

  it("keeps matches when decision is keep", () => {
    const result = redactText("Key: AKIAIOSFODNN7EXAMPLE", [match], { [match.id]: "keep" });
    expect(result.content).toContain("AKIAIOSFODNN7EXAMPLE");
    expect(result.redactions).toBe(0);
  });

  it("isRedacted returns true by default", () => {
    expect(isRedacted(match, {})).toBe(true);
  });

  it("isRedacted returns false when kept", () => {
    expect(isRedacted(match, { [match.id]: "keep" })).toBe(false);
  });
});

describe("redactSections", () => {
  const section: LogSection = {
    id: "sec-1",
    name: "app.log",
    source: "paste",
    content: "Key: AKIAIOSFODNN7EXAMPLE",
    createdAt: "2026-11-24T09:42:30.000Z",
    bytes: 0,
  };

  it("redacts section content", () => {
    const result = redactSections([section], [match], {});
    expect(result.sections[0].content).toContain("[REDACTED:AWS_ACCESS_KEY]");
    expect(result.summary.redacted).toBe(1);
  });
});
