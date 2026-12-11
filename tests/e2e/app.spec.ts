import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { translate } from "./i18n";
import { FIXED_NOW, readStored, seedAppState } from "./seed";

// Pin "today" so every test sees the same date regardless of when CI runs.
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
});

test("app shell loads and primary navigation works", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByText(/^today$/i).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^today$/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /^calendar$/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /^settings$/i })).toBeVisible();

  await page.getByRole("link", { name: /^settings$/i }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { name: /about/i })).toBeVisible();

  await page.getByRole("link", { name: /^calendar$/i }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole("table", { name: translate("en", "calendar.title") })).toBeVisible();
});

test("logging today persists across reload", async ({ page }) => {
  await page.goto("/");

  await page.getByRole("button", { name: /log bleeding today/i }).click();
  await expect(page.getByRole("button", { name: translate("en", "calendar.notBleeding"), exact: true })).toBeVisible();

  // A later visit folds the log into its one line, which opens Remove again.
  await page.reload();
  const summary = page.getByRole("button", { name: /logged today/i });
  await expect(summary).not.toHaveAttribute("aria-expanded");
  await summary.click();
  await expect(page.getByRole("button", { name: translate("en", "calendar.notBleeding"), exact: true })).toBeVisible();
});

test("a failed backup stays visible inside the delete dialog and can be retried", async ({ page }) => {
  await seedAppState(page);
  await page.goto("/settings");
  await page.evaluate(() => {
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => {
      URL.createObjectURL = createObjectURL;
      throw new Error("download blocked");
    };
  });
  await page.getByRole("button", { name: "Delete all data" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.getByRole("button", { name: "Download a backup first" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("The backup couldn't be downloaded. Try again.");
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download a backup first" }).click();
  await download;
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByRole("status")).toContainText("Backup saved");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("5 days, only on this device")).toBeVisible();
});

test("deep links reload correctly for the static app paths", async ({ page }) => {
  await page.goto("/calendar");
  await expect(page.getByLabel(/calendar/i)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /april 2026/i })).toBeVisible();

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: /about/i })).toBeVisible();
  await page.reload();
  await expect(page.getByText(translate("en", "settings.privacy"))).toBeVisible();
});

test("manifest and install assets are served", async ({ page }) => {
  const manifestResponse = await page.request.get("/manifest.webmanifest");
  expect(manifestResponse.ok()).toBe(true);

  const manifest = JSON.parse(await manifestResponse.text()) as Record<string, unknown>;
  expect(manifest).toMatchObject({
    name: "Tide",
    short_name: "Tide",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
  });
  expect((manifest.icons as { purpose: string }[]).map((icon) => icon.purpose).sort()).toEqual([
    "any",
    "any",
    "maskable",
    "maskable",
    "monochrome",
  ]);

  const faviconResponse = await page.request.get("/favicon.ico");
  expect(faviconResponse.ok()).toBe(true);

  const iconResponse = await page.request.get("/icons/icon-192.png");
  expect(iconResponse.ok()).toBe(true);

  const serviceWorkerRegisterResponse = await page.request.get("/registerSW.js");
  expect(serviceWorkerRegisterResponse.ok()).toBe(true);

  await page.goto("/");
  // cover lets iOS report the safe-area insets the shell pads by; without it they read 0.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    "width=device-width, initial-scale=1.0, viewport-fit=cover",
  );
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute(
    "content",
    "default",
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute("href", "/icons/icon-192.png");
});

test("the fertility question is accessible and its answer is saved", async ({ page }) => {
  await seedAppState(page, "en", { showFertility: null, onboardingDismissed: false }, {});
  await page.goto("/");

  const question = page.getByRole("region", { name: translate("en", "onboarding.title") });
  await question.locator("summary").click();
  await expect(question).toBeVisible();
  await expect(page.getByText(translate("en", "today.fertility"), { exact: true })).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page })
    .include(".today-screen")
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  await question.getByRole("button", { name: translate("en", "fertilityAsk.show"), exact: true }).click();
  await expect(question).toBeVisible();

  // The seed script reruns on reload, so read the saved answer directly.
  expect((await readStored(page)).settings.showFertility).toBe(true);
});

test("a past period logs in one go and survives a reload", async ({ page }) => {
  await page.goto("/calendar");

  await page.getByRole("button", { name: translate("en", "calendar.logRange") }).click();
  await page.getByRole("button", { name: /april 6, 2026/i }).click();
  await page.getByRole("button", { name: /april 10, 2026/i }).click();
  await expect(page.locator(".calendar-grid__day.is-logged")).toHaveCount(5);

  await page.reload();
  await expect(page.locator(".calendar-grid__day.is-logged")).toHaveCount(5);
});

test("Today's import link lands on the Import button", async ({ page }) => {
  // A first run: nothing stored, so Today shows the empty state.
  await page.goto("/");
  await expect(page.getByRole("region", { name: translate("en", "onboarding.title") })).toBeVisible();

  await page.getByRole("link", { name: translate("en", "onboarding.import") }).click();
  await expect(page).toHaveURL(/\/settings#import$/);
  const importButton = page.getByRole("button", {
    name: translate("en", "settings.import"),
    exact: true,
  });
  await expect(importButton).toBeFocused();
  // Someone coming from Clue, Flo, drip or Mensinator can see this is their way in.
  await expect(importButton).toHaveAccessibleDescription(translate("en", "settings.importSources"));
  // Fertility estimates stay off until asked for.
  await expect(page.getByRole("switch", { name: translate("en", "settings.showFertility") })).not.toBeChecked();
});

test("Today explains how the next period was worked out", async ({ page }) => {
  await seedAppState(page, "en");
  await page.goto("/");

  await page.getByRole("button", { name: translate("en", "today.cycleInsights") }).click();
  await page.getByText(translate("en", "today.howWorkedOut")).click();
  const sums = page.getByRole("region", { name: translate("en", "today.howWorkedOut") });
  const sheet = page.getByRole("dialog");
  // The seed has one period start, so the 28-day default stands in.
  await expect(sums).toContainText("typical 28-day cycle");
  await expect(sums).toContainText(translate("en", "today.notBirthControl"));
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
});

test("Settings saves expected periods as a calendar file", async ({ page }) => {
  await seedAppState(page, "en");
  await page.goto("/settings");

  // Keep the file's Blob so its text can be read back after the download.
  await page.evaluate(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      (window as unknown as { saved: Blob }).saved = blob as Blob;
      return create(blob);
    };
  });
  await page.getByRole("switch", { name: translate("en", "settings.calendarFertility") }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: translate("en", "settings.exportCalendar") }).click(),
  ]);

  expect(download.suggestedFilename()).toBe("tide-expected-periods-2026-04-15.ics");
  const ics = await page.evaluate(() => (window as unknown as { saved: Blob }).saved.text());
  expect(ics).toMatch(/^BEGIN:VCALENDAR\r\n/);
  expect(ics.match(/^UID:period-\d+-[0-9a-f-]{36}@/gm)).toHaveLength(3);
  expect(ics).toContain("UID:fertile-");
  await expect(
    page.getByRole("status").filter({ hasText: "Calendar file with 3 expected periods and their fertile windows" }),
  ).toBeVisible();
});
