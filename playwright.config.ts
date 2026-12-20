import { defineConfig } from "@playwright/test";

/**
 * Visual regression and browser integration tests.
 *
 * A production build must exist first (`npm run build`). The server runs on
 * port 3200 with an isolated data directory. Baselines are platform-specific
 * (generated on Linux); update them deliberately with
 * `npx playwright test --update-snapshots`.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: {
    toHaveScreenshot: {
      maxDiffPixelRatio: 0.01,
      animations: "disabled",
      caret: "hide",
      scale: "css",
    },
  },
  use: {
    baseURL: "http://127.0.0.1:3200",
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: { viewport: { width: 1280, height: 900 } },
    },
    {
      name: "mobile",
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: {
    command: "corepack npm run start -- --port 3200",
    url: "http://127.0.0.1:3200/api/health",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PORT: "3200",
      DEVPROOF_DATA_DIR: "/tmp/devproof-e2e",
      DEVPROOF_BASE_URL: "http://127.0.0.1:3200",
    },
  },
});
