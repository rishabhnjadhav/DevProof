import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const PAGES: [string, string][] = [
  ["home", "/"],
  ["workspace", "/workspace"],
  ["report", "/report"],
  ["settings", "/settings"],
];

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

for (const [name, url] of PAGES) {
  test(`${name} page`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto(url, { waitUntil: "networkidle" });
    await expect(page.locator("body")).toBeVisible();
    await page.waitForTimeout(300);

    expect(await page.locator("img:not([alt])").count()).toBe(0);
    expect(await page.locator("h1").count()).toBeGreaterThan(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      ),
    ).toBe(false);

    await expect(page).toHaveScreenshot(`${name}.png`, {
      fullPage: true,
      mask: [page.locator("footer").getByText(/©/)],
    });
    expect(errors).toEqual([]);
  });
}

test("shared report page", async ({ page, request }) => {
  const validation = JSON.parse(
    fs.readFileSync(
      path.join(process.cwd(), "rust/fixtures/validation-corpus.json"),
      "utf8",
    ),
  );
  const input = validation.share.find((entry: { name: string }) => entry.name === "valid").input;
  const published = await request.post("/api/reports", { data: input });
  expect(published.status()).toBe(201);
  const { id } = await published.json();

  const errors = watchErrors(page);
  const navigation = await page.goto(`/r/${id}`, { waitUntil: "networkidle" });
  const csp = navigation?.headers()["content-security-policy"] ?? "";
  // The dynamic shared-report route gets a per-request nonce; static pages
  // keep the inline allowance Next's prerendered bootstrap needs.
  expect(csp).toContain("script-src 'self' 'nonce-");
  expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");

  await expect(page.getByRole("heading", { name: "Test" })).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page).toHaveScreenshot("shared-report.png", {
    fullPage: true,
    mask: [page.locator("footer"), page.locator('a[href^="/r/"]')],
  });
  expect(errors).toEqual([]);
});

test("workspace navigation marks the current page", async ({ page }) => {
  await page.goto("/workspace", { waitUntil: "networkidle" });
  // The desktop nav is hidden on mobile but remains in the DOM, so query by
  // attribute rather than by accessible role visibility.
  await expect(
    page.locator('nav[aria-label="Main navigation"] a[aria-current="page"]'),
  ).toHaveText("Workspace");
});

test("skip link is the first keyboard stop", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
});
