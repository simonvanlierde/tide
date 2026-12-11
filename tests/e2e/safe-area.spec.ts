import { expect, type Page, test } from "@playwright/test";
import { formatLongDate } from "../../src/utils/date";
import { translate } from "./i18n";
import { seedAppState } from "./seed";

test.use({ reducedMotion: "reduce" });

// Chromium reports safe-area insets only through this CDP override, and applies them even without
// viewport-fit=cover, which iOS needs (app.spec.ts checks the meta). The values are an iPhone 15 in
// portrait and a 15 Pro Max in landscape, the one wide enough for the rail.
async function setInsets(page: Page, insets: { top?: number; right?: number; bottom?: number; left?: number }) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
}

const px = (page: Page, selector: string, property: "paddingTop" | "paddingBottom") =>
  page.locator(selector).evaluate((element, name) => getComputedStyle(element)[name], property);

test("phone portrait pads the header, tab bar and sheet clear of the status bar and home indicator", async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await seedAppState(page, "en");
  await setInsets(page, { top: 59, bottom: 34 });
  await page.goto("/calendar");

  expect(await px(page, ".app-header", "paddingTop")).toBe("79px");
  expect(await px(page, ".tab-bar", "paddingBottom")).toBe("44px");

  await page.getByRole("button", { name: /^April 14, 2026/ }).click();
  const sheet = page.getByRole("region", { name: formatLongDate("2026-04-14", "en"), exact: true });
  await expect(sheet).toBeVisible();
  const sheetBox = await sheet.boundingBox();
  const tabBox = await page.locator(".tab-bar").boundingBox();
  // The sheet sits on the tab bar, whose padding already holds the home indicator.
  expect(Math.round((sheetBox?.y ?? 0) + (sheetBox?.height ?? 0))).toBe(Math.round(tabBox?.y ?? -1));
});

test("landscape rail and content keep clear of the notch sides and the home indicator", async ({ page }) => {
  await page.setViewportSize({ width: 932, height: 430 });
  await seedAppState(page, "en");
  await setInsets(page, { left: 59, right: 59, bottom: 21 });
  await page.goto("/");

  const rail = await page.locator(".tab-bar").boundingBox();
  const header = await page.locator(".app-header").boundingBox();
  expect(rail?.x).toBeGreaterThanOrEqual(59);
  expect((header?.x ?? 0) + (header?.width ?? 0)).toBeLessThanOrEqual(932 - 59);
  expect(await px(page, ".app-main", "paddingBottom")).toBe("61px");
});

test("the skip link appears clear of the notch in landscape", async ({ page }) => {
  await page.setViewportSize({ width: 932, height: 430 });
  await seedAppState(page, "en");
  await setInsets(page, { left: 59, right: 59, bottom: 21 });
  await page.goto("/");

  const skipLink = page.getByRole("link", { name: translate("en", "app.skipToContent") });
  // A Tab sent before React renders the link moves focus past it.
  await expect(skipLink).toBeAttached();
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  expect((await skipLink.boundingBox())?.x).toBeGreaterThanOrEqual(59);
});
