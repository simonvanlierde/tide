import { expect, type Page, test } from "@playwright/test";
import { findOverflow } from "./overflow";
import { ROUTES } from "./routes";
import { CYCLE_HISTORY, FIXED_NOW, LATE_HISTORY, MISSED_LOG_HISTORY, openApp, seedAppState } from "./seed";

// WCAG 1.4.10 Reflow: at 320 CSS px wide, content must not scroll sideways.
test.use({ viewport: { width: 320, height: 640 } });

for (const language of ["en", "nl", "de", "fr", "es"] as const) {
  test(`${language} navigation stays reachable with 200% text at 320 px`, async ({ page }) => {
    await seedAppState(page, language);
    await openApp(page, "/settings");
    await expect(page.locator(".tab-item")).toHaveCount(3);
    await expect(page.locator(".tab-item__label")).toHaveCount(3);
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    for (const tab of await page.locator(".tab-item").all()) {
      const bounds = await tab.evaluate((element) => {
        const boxes = [element, ...element.children].map((child) => child.getBoundingClientRect());
        return boxes.map(({ left, right, bottom }) => ({ left, right, bottom }));
      });
      for (const box of bounds) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(320);
        expect(box.bottom).toBeLessThanOrEqual(640);
      }
      await tab.focus();
      await expect(tab).toBeFocused();
    }
    const labelsFit = await page
      .locator(".tab-item__label")
      .evaluateAll((labels) => labels.every((label) => label.scrollWidth <= label.clientWidth + 1));
    expect(labelsFit).toBe(true);
    await page.locator(".tab-item").nth(1).click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.locator(".tab-item").nth(2).click();
    await expect(page).toHaveURL(/\/settings$/);
  });
}

// Every route's seeded screens are checked at 320 px in viewport.spec.ts and in the 400% zoom
// cases below, and the first-run Today card in onboarding.spec.ts. A first visit with no data
// changes Calendar (its first-visit help) and Settings (nothing to export).
test("Calendar and Settings fit at 320 px on a first visit", async ({ page }) => {
  await page.clock.setFixedTime(FIXED_NOW);
  for (const path of ["/calendar", "/settings"]) {
    await openApp(page, path);
    expect.soft(await findOverflow(page), path).toEqual([]);
  }
});

// The hint is the longest text in a Cycle history row; German and French run longest.
for (const language of ["en", "de", "fr"] as const) {
  test(`${language} Cycle history reflows with the missed-log hint at 320 px`, async ({ page }) => {
    await seedAppState(page, language, {}, MISSED_LOG_HISTORY);
    await page.goto("/");
    await page.locator(".fact-list__more").click();
    await expect(page.locator(".cycle-history__hint")).toHaveCount(1);
    await page.locator(".cycle-history__hint").scrollIntoViewIfNeeded();
    expect(await findOverflow(page)).toEqual([]);
  });
}

// WCAG 1.4.10 Reflow also names 400% zoom, which a 1280 x 1024 window reaches as
// 320 x 256 CSS px. The overlays are the tallest, widest content a route can hold.
test.describe("400% zoom (320 x 256 px)", () => {
  test.use({ viewport: { width: 320, height: 256 } });

  async function expectNoSidewaysScroll(page: Page) {
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
    expect(await findOverflow(page)).toEqual([]);
  }

  for (const path of ROUTES) {
    test(`${path} reflows without sideways scrolling`, async ({ page }) => {
      await seedAppState(page, "en");
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      await expectNoSidewaysScroll(page);

      // Each overlay a route offers: the day editor on Today and Calendar, the
      // confirmation dialog on Settings.
      if (path === "/") {
        await page.getByRole("button", { name: /Logged today/ }).click();
        await expect(page.locator(".day-editor")).toBeVisible();
      } else if (path === "/calendar") {
        await page.locator(".calendar-grid__day.is-logged").first().click();
        await expect(page.locator(".day-editor")).toBeVisible();
      } else if (path === "/settings") {
        await page.getByRole("button", { name: "Delete all data" }).click();
        await expect(page.getByRole("dialog")).toBeVisible();
      } else {
        return;
      }
      await expectNoSidewaysScroll(page);
    });
  }

  // With history the dial centre holds three lines: today, then the forecast and its date
  // ("Period in 12 days"), or the late count and the expected date.
  for (const [state, history] of [
    ["cycle history", CYCLE_HISTORY],
    ["a late period", LATE_HISTORY],
  ] as const) {
    for (const language of ["en", "nl", "de", "fr", "es"] as const) {
      test(`${language} Today with ${state} reflows`, async ({ page }) => {
        await seedAppState(page, language, {}, history);
        await openApp(page, "/");
        await expect(page.locator(".cycle-dial__estimate")).toBeVisible();
        await expectNoSidewaysScroll(page);
      });
    }
  }
});

// French runs the longest Today title; it may wrap, but never touch the wordmark.
test("fr header keeps the title clear of the wordmark at 320 px", async ({ page }) => {
  await seedAppState(page, "fr");
  await page.goto("/");
  const gap = await page.locator(".app-header").evaluate((header) => {
    const wordmark = (header.querySelector(".app-wordmark") as Element).getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(header.querySelector(".app-header__title") as Node);
    return Math.min(...[...range.getClientRects()].map((rect) => rect.left)) - wordmark.right;
  });
  expect(gap).toBeGreaterThanOrEqual(8);
});
