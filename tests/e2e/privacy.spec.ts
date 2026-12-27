import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { builtPolicy, servePolicy } from "./csp";
import { translate } from "./i18n";
import { ROUTES } from "./routes";
import { FIXED_NOW, readStored, seedAppState } from "./seed";

/**
 * Check app-owned storage and requests on a first visit to every route, and after the flows
 * that load code on demand or make files.
 * Hosting can add scripts or reporting headers, so production needs a separate live check.
 */

// Origins a page may request besides its own. A visitor counter on another origin
// goes here by name, with a line in docs/privacy.md and its origin in public/_headers.
const OTHER_ORIGINS: string[] = [];
// How long a page may sit idle before the checks. Storage or a request made later
// than this, or only after an action the flow test below does not take, is not seen.
const SETTLE_MS = 3_000;
// What the app itself keeps on a first visit, named so that anything new fails here:
// the saved state and the offline shell (a service worker and its precache).
// docs/privacy.md has to say the same.
const OWN_STORAGE = { localStorage: ["tide.period-tracker.state.v1"], cachePrefix: "workbox-precache" };

/** Record the origin of every request, on the context so workers count too (service workers in Chromium only). */
function captureOrigins(context: BrowserContext) {
  const origins = new Set<string>();
  context.on("request", (request) => {
    if (request.url().startsWith("http")) origins.add(new URL(request.url()).origin);
  });
  return origins;
}

async function expectOnlyOwnTraces(page: Page, context: BrowserContext, origins: Set<string>) {
  expect(await context.cookies()).toEqual([]);
  const stored = await page.evaluate(async () => ({
    localStorage: Object.keys(localStorage).sort(),
    sessionStorage: sessionStorage.length,
    indexedDB: (await indexedDB.databases()).map((db) => db.name),
    caches: await caches.keys(),
    serviceWorkers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
  expect(stored.localStorage.filter((key) => !OWN_STORAGE.localStorage.includes(key))).toEqual([]);
  expect(stored.caches.filter((name) => !name.startsWith(OWN_STORAGE.cachePrefix))).toEqual([]);
  expect(stored.serviceWorkers).toBeLessThanOrEqual(1);
  expect({ sessionStorage: stored.sessionStorage, indexedDB: stored.indexedDB }).toEqual({
    sessionStorage: 0,
    indexedDB: [],
  });
  const own = new URL(page.url()).origin;
  // The page's own files must show up, or the capture saw nothing and proves nothing.
  expect([...origins]).toContain(own);
  expect([...origins].filter((origin) => origin !== own && !OTHER_ORIGINS.includes(origin))).toEqual([]);
}

for (const path of ROUTES) {
  test(`${path} sets no cookies, stores nothing and loads only its own files`, async ({ page, context }) => {
    const origins = captureOrigins(context);
    await page.goto(path, { waitUntil: "networkidle" });
    await expect(page.getByRole("main")).toBeVisible();
    await page.waitForTimeout(SETTLE_MS);
    await expectOnlyOwnTraces(page, context, origins);
  });
}

// The route loop sees first visits only. The forecast explainer, the calendar file and
// the other-app import are separate chunks loaded on first use, so they run here, under the
// built Content-Security-Policy; csp.spec.ts does not open them.
test("logging, exporting, importing and deleting keep to the same storage and origin", async ({ page, context }) => {
  const origins = captureOrigins(context);
  const { policy } = await builtPolicy(page);
  const violations = await servePolicy(page, policy);
  const en = (key: Parameters<typeof translate>[1]) => translate("en", key);
  const button = (key: Parameters<typeof translate>[1]) => page.getByRole("button", { name: en(key), exact: true });
  await page.clock.setFixedTime(FIXED_NOW);
  expect((await page.goto("/"))?.headers()["content-security-policy"]).toBe(policy);

  await page.getByRole("button", { name: /log bleeding today/i }).click();
  await page.getByText(en("dayEditor.moreDetails"), { exact: true }).click();
  const note = page.getByRole("textbox", { name: en("diary.note"), exact: true });
  await note.fill("A quiet day.");
  await note.blur();
  await expect(page.getByText(en("diary.saved"), { exact: true })).toBeVisible();
  await button("common.close").click();
  await button("today.cycleInsights").click();
  await page.getByText(en("today.howWorkedOut")).click();
  await expect(page.getByRole("region", { name: en("today.howWorkedOut") })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: en("nav.settings"), exact: true }).click();
  const backup = page.waitForEvent("download");
  await button("settings.export").click();
  expect((await backup).suggestedFilename()).toMatch(/\.json$/);
  const calendar = page.waitForEvent("download");
  await button("settings.exportCalendar").click();
  expect((await calendar).suggestedFilename()).toMatch(/\.ics$/);

  await page.getByLabel(en("settings.importFile"), { exact: true }).setInputFiles({
    name: "measurements.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify([{ date: "2026-03-01", type: "period", value: {} }])),
  });
  await page
    .getByRole("dialog")
    .getByRole("button", { name: en("settings.importMergeAction"), exact: true })
    .click();
  await expect(page.getByRole("status").filter({ hasText: "Imported 1 logged day." })).toBeVisible();
  // Delete all removes the backup and legacy keys too, so a leak into one of them shows only here.
  await expectOnlyOwnTraces(page, context, origins);

  await button("settings.reset").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: en("settings.reset"), exact: true })
    .click();
  await expect(page.getByRole("status").filter({ hasText: en("settings.resetSuccess") })).toBeVisible();

  await page.waitForTimeout(SETTLE_MS);
  await expectOnlyOwnTraces(page, context, origins);
  expect(violations).toEqual([]);
});

// Headless Chromium on Linux has no Web Share, so a stub stands in for the phone's share
// sheet: it records each file's name and type and sends nothing anywhere.
test.describe("on a touch-first phone", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("backups and calendar files go to the share sheet and stay on the device", async ({ page, context }) => {
    const origins = captureOrigins(context);
    const en = (key: Parameters<typeof translate>[1]) => translate("en", key);
    // canShare says yes to JSON and calendar files, as iOS Safari does. Chromium's share
    // allow-list has neither type, so Android Chrome takes the download path.
    await page.addInitScript(() => {
      const shared: string[] = [];
      Object.assign(window, { shared });
      Object.assign(navigator, {
        canShare: () => true,
        share: ({ files = [] }: ShareData) => {
          for (const file of files) shared.push(`${file.name} ${file.type}`);
          return Promise.resolve();
        },
      });
    });
    await seedAppState(page, "en");
    const downloads: string[] = [];
    page.on("download", (download) => downloads.push(download.suggestedFilename()));
    await page.goto("/settings");

    await page.getByRole("button", { name: /^Export/ }).click();
    await expect(page.getByRole("status").filter({ hasText: en("settings.exportShared") })).toBeVisible();
    expect((await readStored(page)).settings.lastBackupOn).toBe("2026-04-15");
    await page.getByRole("button", { name: en("settings.exportCalendar"), exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "ready to save or send" })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual([
      "tide-backup-2026-04-15.json application/json",
      "tide-expected-periods-2026-04-15.ics text/calendar",
    ]);
    expect(downloads).toEqual([]);

    await page.waitForTimeout(SETTLE_MS);
    await expectOnlyOwnTraces(page, context, origins);
  });
});
