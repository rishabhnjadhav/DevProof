import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Runs only against a build made with NEXT_PUBLIC_DEVPROOF_RUST_WASM=1 and
 * generated public/wasm artifacts:
 *
 *   ./scripts/build-wasm.sh
 *   NEXT_PUBLIC_DEVPROOF_RUST_WASM=1 npm run build
 *   DEVPROOF_WASM_E2E=1 npx playwright test tests/e2e/wasm.spec.ts
 */
test("workspace analysis uses the WASM engine when enabled", async ({ page }) => {
  test.skip(
    process.env.DEVPROOF_WASM_E2E !== "1",
    "requires a NEXT_PUBLIC_DEVPROOF_RUST_WASM=1 build and public/wasm artifacts",
  );

  const corpus = JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), "rust/fixtures/analysis-corpus.json"),
      "utf8",
    ),
  );
  const entry = corpus.find((item: { name: string }) => item.name === "sample-api");
  const sample = entry.sections
    .map((section: { content: string }) => section.content)
    .join("\n\n");

  const messages: string[] = [];
  page.on("console", (message) => messages.push(message.text()));

  await page.goto("/workspace", { waitUntil: "networkidle" });
  await page.getByRole("textbox", { name: /Content for/ }).first().fill(sample);
  await page.getByRole("button", { name: "Analyze logs" }).click();

  await expect
    .poll(() => messages.some((message) => message.includes("DevProof analysis engine: rust-wasm")), {
      timeout: 30_000,
    })
    .toBe(true);
});
