import { expect, test } from "@playwright/test";
import { hitExtents } from "./overflow";
import { openApp, seedAppState } from "./seed";

const TARGETS = [
  ".segmented__option",
  ".switch",
  ".info-popover__trigger",
  ".colophon__link",
  ".text-action",
  ".secondary-action",
];

for (const width of [320, 390]) {
  test(`Settings controls are 44px touch targets at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedAppState(page, "de");
    await openApp(page, "/settings");
    // The drawn control may be smaller than its hit area. 43.75: 44 px less one probe step.
    const extents = await hitExtents(page.locator(TARGETS.join(",")), "y", 12);
    expect(extents.length).toBeGreaterThan(0);
    expect(extents.filter(({ extent }) => extent < 43.75)).toEqual([]);
  });
}

test("the delete row keeps clear of the calendar options above it", async ({ page }) => {
  await seedAppState(page, "en");
  await openApp(page, "/settings");
  const gap = await page.evaluate(() => {
    const danger = document.querySelector(".data-group--danger") as HTMLElement;
    const above = danger.previousElementSibling as HTMLElement;
    const button = danger.querySelector("button") as HTMLElement;
    return button.getBoundingClientRect().top - above.getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThanOrEqual(24);
});
