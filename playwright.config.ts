import process from "node:process";
import { defineConfig, devices } from "@playwright/test";

const ci = Boolean(process.env.CI);
// Not vite preview's default 4173, so another app's preview server is never mistaken
// for this one. --strictPort fails the run if it is taken, instead of serving on
// another port the tests never reach.
const port = process.env.E2E_PORT ?? "4179";
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: ci,
  // The hosted runner has 4 vCPUs; the default uses half of them.
  workers: ci ? 4 : undefined,
  // A test that passes only on a retry still fails the run, so a flaky test shows.
  retries: ci ? 2 : 0,
  failOnFlakyTests: ci,
  reporter: ci ? [["github"], ["html", { open: "never" }]] : [["list"], ["html", { open: "never" }]],
  use: { baseURL: url, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // `just ts-shots` only: the normal run has no such project, so it skips tests/shots.
    ...(process.env.SHOTS ? [{ name: "shots", testDir: "tests/shots", use: { ...devices["Desktop Chrome"] } }] : []),
    // `WEBKIT=1` only (the webkit workflow): the core flows in Safari's engine, which iOS installs
    // run. The other specs check layout or Chromium-only APIs and stay on chromium.
    ...(process.env.WEBKIT
      ? [
          {
            name: "webkit",
            use: { ...devices["Desktop Safari"] },
            testMatch: [
              "app.spec.ts",
              "onboarding.spec.ts",
              "day-editor-sheet.spec.ts",
              "dialog-steady.spec.ts",
              "calendar-focus.spec.ts",
              "calendar-feedback.spec.ts",
              "diary.spec.ts",
              "privacy.spec.ts",
              "pwa-update.spec.ts",
              "pwa-offline.spec.ts",
            ],
          },
        ]
      : []),
  ],
  // The tests run against the production build, which is what the Cloudflare Worker serves.
  webServer: {
    command: `pnpm build && pnpm preview --host 127.0.0.1 --port ${port} --strictPort`,
    url,
    // Always a fresh build: a server left running may serve an older one.
    reuseExistingServer: false,
    // A cold `vite build` outruns the 60s default.
    timeout: 180_000,
  },
});
