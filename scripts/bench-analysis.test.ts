/**
 * Benchmarks the TypeScript analysis engine on the shared datasets produced
 * by `scripts/generate-bench-data.mjs`.
 *
 *   node scripts/generate-bench-data.mjs
 *   npm test -- scripts/bench-analysis.test.ts
 *   cargo run --release --manifest-path rust/Cargo.toml -p devproof-core \
 *     --example bench_analysis -- rust/target/bench-data
 *
 * Two warm-up runs are followed by repeated measured runs; the median is
 * reported. RSS is coarse process-wide memory, not an isolated heap figure.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { analyzeLogs } from "@/lib/analysis";
import type { LogSection } from "@/lib/types";

const directory = path.resolve(
  process.cwd(),
  process.env.DEVPROOF_BENCH_DIR ?? "rust/target/bench-data",
);

const datasets = ["small", "medium", "large", "repeated", "stack"] as const;
const runs: Record<(typeof datasets)[number], number> = {
  small: 30,
  medium: 15,
  large: 5,
  repeated: 10,
  stack: 10,
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

describe("analysis benchmark", () => {
  it.skipIf(!fs.existsSync(path.join(directory, "small.json")))(
    "measures the TypeScript engine",
    { timeout: 180_000 },
    () => {
      console.log(`engine: TypeScript (Node ${process.version})`);
      console.log("dataset,median_ms,min_ms,mean_ms,MiB_per_s,rss_mb");
      for (const name of datasets) {
        const sections: LogSection[] = JSON.parse(
          fs.readFileSync(path.join(directory, `${name}.json`), "utf8"),
        );
        const bytes = sections.reduce(
          (total, section) => total + Buffer.byteLength(section.content, "utf8"),
          0,
        );

        for (let index = 0; index < 2; index += 1) analyzeLogs(sections);

        const times: number[] = [];
        for (let index = 0; index < runs[name]; index += 1) {
          const started = performance.now();
          analyzeLogs(sections);
          times.push(performance.now() - started);
        }

        const medianMs = median(times);
        const minMs = Math.min(...times);
        const meanMs = times.reduce((total, value) => total + value, 0) / times.length;
        const mibPerSecond = bytes / 1048576 / (medianMs / 1000);
        const rssMb = process.memoryUsage().rss / 1048576;
        console.log(
          `${name},${medianMs.toFixed(2)},${minMs.toFixed(2)},${meanMs.toFixed(2)},${mibPerSecond.toFixed(1)},${rssMb.toFixed(0)}`,
        );
      }
    },
  );
});
