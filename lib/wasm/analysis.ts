import { analyzeLogs } from "@/lib/analysis";
import type { AnalysisResult, LogSection } from "@/lib/types";

/**
 * Browser-side Rust/WASM analysis, behind a build-time feature flag.
 *
 * Default: disabled. When `NEXT_PUBLIC_DEVPROOF_RUST_WASM=1`, the wasm-bindgen
 * no-modules glue is loaded from `/wasm/` after mount and used for analysis.
 * TypeScript remains the fallback for a disabled flag, a missing artifact, an
 * initialization failure or a runtime error.
 *
 * Nothing leaves the browser: the WASM module is fetched from the same origin
 * and runs locally.
 */

interface WasmAnalysisExports {
  analyzeLogs(sectionsJson: string, analyzedAt: string): string;
}

type WasmInitArg =
  | string
  | URL
  | Request
  | { module_or_path?: string | URL | Request };

// The generated glue puts the JS wrappers on the init function object, while
// awaiting init resolves to the raw WebAssembly exports.
type WasmBindgen = ((arg?: WasmInitArg) => Promise<unknown>) & WasmAnalysisExports;

declare global {
  interface Window {
    wasm_bindgen?: WasmBindgen;
  }
}

const ENABLED = process.env.NEXT_PUBLIC_DEVPROOF_RUST_WASM === "1";
const GLUE_URL = process.env.NEXT_PUBLIC_DEVPROOF_RUST_WASM_GLUE ?? "/wasm/devproof_wasm.js";
const BINARY_URL = process.env.NEXT_PUBLIC_DEVPROOF_RUST_WASM_BIN ?? "/wasm/devproof_wasm_bg.wasm";

let loading: Promise<WasmAnalysisExports | null> | null = null;
let initialized: WasmAnalysisExports | null = null;

/** Whether the build enables the Rust/WASM analysis path. */
export function wasmAnalysisEnabled(): boolean {
  return ENABLED;
}

function loadGlue(url: string): Promise<void> {
  if (typeof window.wasm_bindgen === "function") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>("script[data-devproof-wasm]");
    const script = existing ?? document.createElement("script");
    const onLoad = () => resolve();
    const onError = () => reject(new Error(`Could not load ${url}`));
    script.addEventListener("load", onLoad, { once: true });
    script.addEventListener("error", onError, { once: true });
    if (!existing) {
      script.src = url;
      script.async = true;
      script.dataset.devproofWasm = "true";
      document.head.appendChild(script);
    }
  });
}

/**
 * Load and initialize the WASM module once. Never rejects: failures resolve to
 * `null` so callers fall back to TypeScript.
 */
export function preloadWasmAnalysis(): Promise<WasmAnalysisExports | null> {
  if (!ENABLED || typeof window === "undefined") return Promise.resolve(null);
  if (initialized) return Promise.resolve(initialized);
  if (loading) return loading;
  loading = (async () => {
    try {
      await loadGlue(GLUE_URL);
      const init = window.wasm_bindgen;
      if (typeof init !== "function" || typeof init.analyzeLogs !== "function") {
        throw new Error("wasm-bindgen glue did not register an initializer");
      }
      await init({ module_or_path: BINARY_URL });
      initialized = init;
      return initialized;
    } catch (error) {
      console.warn("DevProof Rust/WASM analysis unavailable; using TypeScript.", error);
      return null;
    }
  })();
  return loading;
}

export type AnalysisEngine = "rust-wasm" | "typescript";

export interface AnalysisOutcome {
  analysis: AnalysisResult;
  engine: AnalysisEngine;
}

/**
 * Analyze with WASM when available, falling back to TypeScript on any error.
 * Callers must await this instead of calling `analyzeLogs` directly.
 */
export async function analyzeLogsWithFallback(
  sections: LogSection[],
): Promise<AnalysisOutcome> {
  const wasm = await preloadWasmAnalysis();
  if (wasm) {
    try {
      const result = JSON.parse(
        wasm.analyzeLogs(JSON.stringify(sections), new Date().toISOString()),
      ) as AnalysisResult;
      announceEngine("rust-wasm");
      return { analysis: result, engine: "rust-wasm" };
    } catch (error) {
      console.warn("DevProof Rust/WASM analysis failed; using TypeScript.", error);
    }
  }
  announceEngine("typescript");
  return { analysis: analyzeLogs(sections), engine: "typescript" };
}

let announcedEngine: AnalysisEngine | null = null;

/** One informational line per session, also used by the browser tests. */
function announceEngine(engine: AnalysisEngine): void {
  if (announcedEngine === engine) return;
  announcedEngine = engine;
  console.info(`DevProof analysis engine: ${engine}`);
}
