/**
 * Records the Phase 2 analysis corpus from the real TypeScript engine.
 *
 * Each case stores the exact input sections and the complete AnalysisResult
 * produced by `analyzeLogs`, with only the wall-clock `analyzedAt` normalized.
 * The Rust differential test replays every case and compares the full output.
 *
 * To re-record after an intentional behaviour change:
 *   DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/analysis-fixtures.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { analyzeLogs } from "@/lib/analysis";
import { SAMPLE_SECTIONS } from "@/lib/sample-log";
import type { AnalysisResult, LogSection } from "@/lib/types";
import { byteSize } from "@/lib/utils";

const FIXED_NOW = "2026-01-01T00:00:00.000Z";
const FIXTURE_PATH = fileURLToPath(new URL("../rust/fixtures/analysis-corpus.json", import.meta.url));

function section(id: string, content: string, name = "app.log"): LogSection {
  return {
    id,
    name,
    source: "paste",
    content,
    createdAt: FIXED_NOW,
    bytes: byteSize(content),
  };
}

function repeat(lines: string[], times: number): string {
  const output: string[] = [];
  for (let index = 0; index < times; index += 1) {
    for (const line of lines) output.push(line.replaceAll("{i}", String(index)));
  }
  return output.join("\n");
}

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const FUZZ_FRAGMENTS = [
  "2026-11-24T09:41:15.441Z ",
  "[2026-11-24T09:41:15] ",
  "Nov 24 09:41:15 ",
  "09:41:15 ",
  "ERROR ",
  "WARN ",
  "INFO ",
  "DEBUG ",
  "TRACE ",
  "CRITICAL ",
  "error: ",
  "warning: ",
  "TypeError: Cannot read properties of undefined (reading 'total')",
  "ValueError: bad value",
  "panic: runtime error",
  "Uncaught Error: boom",
  "HTTP/1.1 503 Service Unavailable",
  "statusCode=500",
  "    at calculateTotal (src/orders/pricing.ts:84:19)",
  "    at async createOrder (src/orders/service.ts:142:11)",
  '  File "/srv/app/main.py", line 10, in <module>',
  "\tat com.acme.Service.run(Service.java:42)",
  "   at Foo.Bar() in C:\\src\\Foo.cs:line 42",
  "\t/home/me/main.go:12 +0x1d",
  "\tfrom app.rb:12:in `foo'",
  "  src/components/app.ts:10:5",
  "see src/app/main.ts:12:4",
  "id 123e4567-e89b-12d3-a456-426614174000",
  "took 120ms 0xdeadbeef",
  "https://example.com/x.ts",
  "user@example.com",
  "🔥 emoji",
  "café",
  "\u00a0nbsp",
  "\uFEFFbom",
  "",
  "   ",
  "\t",
];

function fuzzCases(): { name: string; sections: LogSection[] }[] {
  // Tunable for one-off deep fuzzing; the committed corpus uses the defaults.
  const caseCount = Number(process.env.DEVPROOF_FUZZ_CASES ?? 10);
  const lineCount = Number(process.env.DEVPROOF_FUZZ_LINES ?? 80);
  return Array.from({ length: caseCount }, (_, caseIndex) => {
    const random = mulberry32(0x5eed + caseIndex);
    const sectionCount = 1 + Math.floor(random() * 2);
    const sections = Array.from({ length: sectionCount }, (_, sectionIndex) => {
      const lines = Array.from({ length: lineCount }, () => {
        const fragmentCount = 1 + Math.floor(random() * 3);
        return Array.from(
          { length: fragmentCount },
          () => FUZZ_FRAGMENTS[Math.floor(random() * FUZZ_FRAGMENTS.length)],
        ).join("");
      });
      return section(
        `fuzz-${caseIndex}-${sectionIndex}`,
        lines.join("\n"),
        `fuzz-${caseIndex}-${sectionIndex}.log`,
      );
    });
    return { name: `fuzz-${caseIndex}`, sections };
  });
}

function cases(): { name: string; sections: LogSection[] }[] {
  const sampleApi = SAMPLE_SECTIONS[0];
  const sampleWorker = SAMPLE_SECTIONS[1];

  // Separator lines keep each error's extracted stack small while still
  // exercising the error/timestamp caps.
  const capsErrors = [
    ...Array.from(
      { length: 350 },
      (_, index) => `ERROR capped error ${index}\nfiller line ${index}`,
    ),
    ...Array.from(
      { length: 600 },
      (_, index) => `2026-11-24T09:41:15.441Z INFO timestamp tick ${index}`,
    ),
  ].join("\n");

  const capsFiles = Array.from({ length: 320 }, (_, index) => `see src/text/file${index}.ts`).join(
    "\n",
  );

  const capsRepeated = Array.from(
    { length: 70 },
    (_, index) =>
      `ERROR unique failure ${index}\nfiller ${index}\nERROR unique failure ${index}\nfiller ${index}`,
  ).join("\n");

  const capsRelated = Array.from(
    { length: 200 },
    (_, index) =>
      `context before two ${index}\ncontext before one ${index}\nERROR related ${index}\ncontext after one ${index}\ncontext after two ${index}`,
  ).join("\n");

  const longStack = [
    "TypeError: deep stack",
    ...Array.from({ length: 260 }, (_, index) => `    at level${index} (src/deep/file${index}.ts:${index + 1}:2)`),
  ].join("\n");

  return [
    { name: "empty-input", sections: [] },
    { name: "empty-section", sections: [section("empty", "")] },
    { name: "sample-api", sections: [sampleApi] },
    { name: "sample-worker", sections: [sampleWorker] },
    { name: "sample-both", sections: SAMPLE_SECTIONS },
    {
      name: "malformed-lines",
      sections: [
        section(
          "malformed",
          [
            "   ",
            "not a timestamp 99:99:99",
            "ERROR",
            "[INFO]",
            "\ttabbed nonsense",
            "x".repeat(2_100),
            "a\u0000b",
            "line with only \r",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "python-traceback",
      sections: [
        section(
          "python",
          [
            "Traceback (most recent call last):",
            '  File "/srv/app/main.py", line 10, in <module>',
            "    run()",
            '  File "/srv/app/main.py", line 4, in run',
            '    raise ValueError("bad value")',
            "ValueError: bad value",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "node-stack",
      sections: [
        section(
          "node",
          [
            "Uncaught TypeError: Cannot read properties of undefined (reading 'total')",
            "    at calculateTotal (src/orders/pricing.ts:84:19)",
            "    at async createOrder (src/orders/service.ts:142:11)",
            "    at Object.<anonymous> (/app/node_modules/foo/index.js:10:3)",
            "    at file:///app/src/main.mjs:5:7",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "java-stack",
      sections: [
        section(
          "java",
          [
            'java.lang.NullPointerException: Cannot invoke "String.length()" because "name" is null',
            "\tat com.acme.OrderService.total(OrderService.java:42)",
            "\tat com.acme.Main.main(Main.java:10)",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "dotnet-stack",
      sections: [
        section(
          "dotnet",
          [
            "System.InvalidOperationException: Sequence contains no elements",
            "   at System.Linq.Enumerable.First[T](IEnumerable`1 source)",
            "   at Acme.App.Program.Main(String[] args) in C:\\src\\Program.cs:line 42",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "go-panic",
      sections: [
        section(
          "go",
          [
            "panic: runtime error: invalid memory address or nil pointer dereference",
            "[signal SIGSEGV: segmentation violation code=0x1 addr=0x0 pc=0x123]",
            "goroutine 1 [running]:",
            "main.main()",
            "\t/home/me/project/main.go:12 +0x1d",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "ruby-stack",
      sections: [
        section(
          "ruby",
          [
            "NameError: undefined local variable or method `foo' for main:Object",
            "\tfrom app.rb:12:in `block in run'",
            "\tfrom app.rb:20:in `run'",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "generic-frames",
      sections: [
        section(
          "generic",
          [
            "  src/components/app.ts:10:5",
            "  lib/util.py:3",
            "at package.module.Class.method(File.java:1)",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "timestamps",
      sections: [
        section(
          "timestamps",
          [
            "2026-11-24T09:41:15.441Z INFO iso",
            "2026-11-24 09:41:15.441 INFO date-time",
            "[2026-11-24T09:41:15] INFO bracketed",
            "Nov 24 09:41:15 host app[123]: started",
            "09:41:15 INFO tick",
            "2026-11-24T09:41:15+02:00 ERROR offset",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "file-references",
      sections: [
        section(
          "files",
          [
            "opened src/app/main.ts:12:4",
            "see ./lib/util.py and ../shared/thing.rb",
            "windows C:\\src\\Program.cs:42",
            "https://example.com/remote.ts:1:2",
            "duplicate src/app/main.ts:12:4",
            "trailing (src/quoted.ts)",
            "no-ext README",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "repeated-errors",
      sections: [
        section(
          "repeated",
          [
            "ERROR failed to load user 123e4567-e89b-12d3-a456-426614174000 after 10ms",
            "ERROR failed to load user 999e4567-e89b-12d3-a456-426614174999 after 20ms",
            "ERROR hex 0xdeadbeef",
            "ERROR hex 0xcafe",
            "WARN something",
            "TypeError: bad thing at 'one' 1",
            "TypeError: bad thing at 'two' 2",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "warnings-only",
      sections: [
        section(
          "warnings",
          ["WARN disk almost full", "warning: deprecated api", "NOTICE informational", "INFO fine"].join(
            "\n",
          ),
        ),
      ],
    },
    {
      name: "mixed-formats",
      sections: [
        section("mixed", `${sampleApi.content}\n${sampleWorker.content}`),
        section(
          "extra",
          [
            "Traceback (most recent call last):",
            '  File "x.py", line 1, in <module>',
            "    boom()",
            "ValueError: exploded",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "crlf",
      sections: [
        section(
          "crlf",
          "ERROR one\r\nTypeError: two\r\n    at foo (a.ts:1:2)\r\nWARN three\r\n",
        ),
      ],
    },
    {
      name: "unicode",
      sections: [
        section(
          "unicode",
          [
            "2026-11-24T09:41:15.441Z ERROR café 🔥 failed",
            "TypeError: значение undefined",
            "    at функция (src/файл.ts:10:2)",
            "user@example.com",
            "١٢٣٤-١١-٢٤ ERROR arabic digits",
            "ERROR emoji 😀😀😀",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "http-errors",
      sections: [
        section(
          "http",
          [
            "HTTP/1.1 503 Service Unavailable",
            "statusCode=500",
            "response 502",
            "GET /x 404 Not Found",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "error-without-stack",
      sections: [section("no-stack", "ERROR something failed\nTypeError: boom\nnext line")],
    },
    {
      name: "multi-section",
      sections: [
        section("one", "ERROR first"),
        section("two", ""),
        section("three", "WARN third\n    at x (y.ts:1:2)"),
      ],
    },
    {
      name: "caps-errors-timestamps",
      sections: [section("caps-errors", capsErrors)],
    },
    {
      name: "caps-files",
      sections: [section("caps-files", capsFiles)],
    },
    {
      name: "caps-repeated",
      sections: [section("caps-repeated", capsRepeated)],
    },
    {
      name: "caps-related",
      sections: [section("caps-related", capsRelated)],
    },
    {
      name: "long-stack",
      sections: [section("long-stack", longStack)],
    },
    {
      name: "level-edges",
      sections: [
        section(
          "levels",
          [
            "ERRORED not a level",
            "no error here",
            "[ERROR] bracketed",
            "critical: catastrophic",
            "err something",
            "notice something",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "qualified-exceptions",
      sections: [
        section(
          "exceptions",
          ["com.example.MyException: boom", "Error: generic", "panic: oh no"].join("\n"),
        ),
      ],
    },
    {
      name: "stack-blank-gap",
      sections: [
        section(
          "gap",
          [
            "ERROR request failed",
            "TypeError: boom",
            "    at one (src/a.ts:1:2)",
            "",
            "    at two (src/b.ts:3:4)",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "frame-after-error",
      sections: [
        section("after", "ERROR boom\n    at foo (a.ts:1:2)\n    at bar (b.ts:2:3)"),
      ],
    },
    {
      name: "chained-python",
      sections: [
        section(
          "chained",
          [
            "Traceback (most recent call last):",
            '  File "a.py", line 1, in <module>',
            "    foo()",
            '  File "b.py", line 2, in foo',
            "    bar()",
            "ValueError: first",
            "",
            "During handling of the above exception, another exception occurred:",
            "",
            "Traceback (most recent call last):",
            '  File "c.py", line 3, in <module>',
            "    baz()",
            "KeyError: 'second'",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "unicode-whitespace",
      sections: [
        section(
          "whitespace",
          [
            "\u00a0ERROR nbsp",
            "\uFEFFINFO bom",
            "ERROR\u2003em space",
            "\u200bzero width",
            "\t\tERROR tabs",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "long-frame-line",
      sections: [
        section(
          "long-frame",
          [
            `    at foo (bar.ts:1:2)${" ".repeat(2_100)}`,
            `    at ${"x".repeat(2_005)} (y.ts:1:2)`,
          ].join("\n"),
        ),
      ],
    },
    {
      name: "file-reference-edges",
      sections: [
        section(
          "file-edges",
          [
            "node_modules/@scope/pkg/index.js:10:2",
            "a path with spaces/file.ts:1",
            "`src/backtick.ts`",
            "(src/paren.ts:3:4)",
            `src/${"long".repeat(80)}.ts`,
            "http://x/y.ts and HTTPS://X/Y.TS",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "repeated-quotes",
      sections: [
        section(
          "quotes",
          [
            'ERROR value "a \\"quoted\\" thing" and \'single\'',
            'ERROR value "a \\"quoted\\" thing" and \'single\'',
            `ERROR long "${"x".repeat(250)}"`,
            "ERROR nested '\"' weird",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "astral-quoted",
      sections: [
        section("astral", `ERROR "${"😀".repeat(120)}"\nERROR "${"😀".repeat(120)}"`),
      ],
    },
    {
      name: "astral-quoted-boundary",
      sections: [
        section(
          "astral-boundary",
          `ERROR "${"😀".repeat(101)}"\nERROR "${"😀".repeat(101)}"`,
        ),
      ],
    },
    {
      name: "duplicate-section-ids",
      sections: [
        section("dup", "ERROR first duplicate"),
        section("dup", "WARN second duplicate\n    at x (y.ts:1:2)"),
      ],
    },
    {
      name: "duplicate-section-names",
      sections: [
        section("one", "ERROR no frames here", "same.log"),
        section("two", "ERROR no frames here either", "same.log"),
      ],
    },
    {
      name: "fatal-primary",
      sections: [section("fatal", "ERROR first\nFATAL second\nERROR third")],
    },
    {
      name: "level-word-boundaries",
      sections: [
        section(
          "levels",
          [
            "MYERROR: x",
            "error_code=1",
            "WARNINGS",
            "INFO:",
            "warn-",
            "|DEBUG|",
            "-critical-",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "timestamp-overlap",
      sections: [
        section("overlap", "[2026-11-24T09:41:15.441Z] [ERROR] msg\n2026-11-24 09:41:15 INFO x"),
      ],
    },
    {
      name: "dotnet-no-file",
      sections: [
        section(
          "dotnet-no-file",
          [
            "System.Exception: boom",
            "   at Foo.Bar()",
            "   at Baz.Qux(Int32 value)",
          ].join("\n"),
        ),
      ],
    },
    {
      name: "java-native-method",
      sections: [
        section(
          "java-native",
          ["java.lang.RuntimeException: x", "\tat java.lang.Object.hashCode(Native Method)"].join(
            "\n",
          ),
        ),
      ],
    },
    {
      name: "mixed-line-endings",
      sections: [section("endings", "ERROR a\r\nWARN b\nINFO c\r")],
    },
    {
      name: "truncated-section-lines",
      sections: [section("huge", repeat(["INFO"], 20_005))],
    },
    ...fuzzCases(),
  ];
}

function buildCorpus(): { name: string; sections: LogSection[]; result: AnalysisResult }[] {
  return cases().map((entry) => {
    const result = analyzeLogs(entry.sections);
    return { ...entry, result: { ...result, analyzedAt: FIXED_NOW } };
  });
}

describe("analysis corpus", () => {
  it("matches the recorded TypeScript output", () => {
    const serialized = `${JSON.stringify(buildCorpus(), null, 2)}\n`;
    if (process.env.DEVPROOF_WRITE_FIXTURES === "1") {
      fs.mkdirSync(path.dirname(FIXTURE_PATH), { recursive: true });
      fs.writeFileSync(FIXTURE_PATH, serialized);
    }
    if (!fs.existsSync(FIXTURE_PATH)) {
      throw new Error(
        `Missing ${FIXTURE_PATH}. Record it with DEVPROOF_WRITE_FIXTURES=1 npm test -- scripts/analysis-fixtures.test.ts`,
      );
    }
    expect(serialized).toBe(fs.readFileSync(FIXTURE_PATH, "utf8"));
  });
});
