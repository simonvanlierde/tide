import { expect, test } from "@playwright/test";
import { translate } from "./i18n";
import { findOverflow, hitExtents } from "./overflow";
import { CYCLE_HISTORY, openApp, seedAppState } from "./seed";

const LANGUAGES = ["en", "nl", "de", "fr", "es"] as const;

for (const width of [320, 360, 390]) {
  test(`calendar day cells are 44px touch targets at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await seedAppState(page, "en");
    await openApp(page, "/calendar");
    // The hit area reaches past the drawn cell into the column gap. 43.75: 44 px less one probe step.
    const days = page.locator(".calendar-grid__day");
    expect((await hitExtents(days, "x", 6)).filter(({ extent }) => extent < 43.75)).toEqual([]);
    expect((await hitExtents(days, "y", 6)).filter(({ extent }) => extent < 43.75)).toEqual([]);
  });
}

test("future days, outside-month days and past days read differently", async ({ page }) => {
  await seedAppState(page, "en", { showFertility: false });
  await page.goto("/calendar");
  const style = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => ({ color: getComputedStyle(el).color, opacity: getComputedStyle(el).opacity }));
  const future = await style(".calendar-grid__day.is-future:not(.is-outside-month)");
  const outside = await style(".calendar-grid__day.is-outside-month:not(.is-future)");
  expect(future.opacity).toBe("1");
  expect(future.color).not.toBe(outside.color);
});

test("the legend sets the cycle-day key apart from its neighbour", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedAppState(page, "en", {}, { "2026-04-14": "medium" });
  await page.goto("/calendar");
  const count = page.locator(".calendar-legend__count");
  await expect(count).toBeVisible();
  expect(await count.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth))).toBeGreaterThan(0);
});

for (const language of LANGUAGES) {
  test(`"log a past period" stays on one line at 320px in ${language}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await seedAppState(page, language);
    await page.goto("/calendar");
    const lines = await page.locator(".calendar__actions > .calendar__action").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el.lastChild as Node);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    });
    expect(lines).toBe(1);
  });
}

for (const language of ["de", "fr"] as const) {
  test(`the start range and active details filter fit at 320px with 200% text in ${language}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seedAppState(page, language, {}, { "2026-04-01": "medium", "2026-04-02": "medium" });
    await openApp(page, "/calendar");
    const filter = page.getByRole("combobox", { name: translate(language, "calendar.filterDetails") });
    const symptom = "breastTenderness";
    await expect(filter).toHaveCount(0);
    await page.locator(".calendar-grid__day.is-today").click();
    await page.getByText(translate(language, "dayEditor.moreDetails"), { exact: true }).click();
    await page.getByRole("button", { name: translate(language, `diary.symptom.${symptom}`), exact: true }).click();
    await page.getByRole("button", { name: translate(language, "common.close"), exact: true }).click();

    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await filter.selectOption(symptom);
    await expect(page.locator(".calendar__start-range")).toBeVisible();
    await expect(page.locator(".calendar-grid__day.is-today")).toHaveAccessibleName(
      new RegExp(translate(language, "calendar.filterMatch")),
    );
    expect(await findOverflow(page)).toEqual([]);
  });
}

test("a day is named by its date, with the cycle day in the translated order", async ({ page }) => {
  await seedAppState(page, "de", {}, { "2026-04-14": "medium" });
  await page.goto("/calendar");
  const day = page.getByRole("button", { name: /^15\. April 2026/ });
  await expect(day).toHaveAttribute("aria-pressed", "false");
  await expect(day).not.toHaveAccessibleName(/Bearbeiten/);
  await expect(day).toHaveAccessibleName(/Zyklustag 2/);
});

test("a French day names the cycle day with the number inside the phrase", async ({ page }) => {
  await seedAppState(page, "fr", {}, { "2026-04-14": "medium" });
  await page.goto("/calendar");
  await expect(page.getByRole("button", { name: /^15 avril 2026/ })).toHaveAccessibleName(/Jour 2 du cycle/);
});

// The corner count sits inside the estimate outline, never on it.
for (const [language, width] of [
  ["fr", 320],
  ["en", 390],
] as const) {
  test(`cycle-day numbers clear the estimate outlines at ${width}px in ${language}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedAppState(page, language, {}, CYCLE_HISTORY);
    await openApp(page, "/calendar");
    const cells = await page
      .locator(".calendar-grid__cell:has(.is-fertile, .is-ovulation, .is-predicted-period)")
      .evaluateAll((els) =>
        els.flatMap((cell) => {
          const day = cell.querySelector(".calendar-grid__day");
          const count = cell.querySelector(".calendar-grid__period-day");
          if (!day || !count) return [];
          const box = day.getBoundingClientRect();
          const num = count.getBoundingClientRect();
          const style = getComputedStyle(day);
          const edge = Number.parseFloat(style.borderTopWidth);
          // The outline's inner edge is the box inset by its width, with the corner
          // rounded at the radius minus that width: the count's top-right must sit inside it.
          const radius = Number.parseFloat(style.borderTopRightRadius);
          const dx = Math.max(0, num.right - (box.right - radius));
          const dy = Math.max(0, box.top + radius - num.top);
          const inCorner = dx > 0 && dy > 0;
          return [
            {
              day: day.getAttribute("aria-label"),
              clear:
                num.top >= box.top + edge &&
                num.right <= box.right - edge &&
                (!inCorner || Math.hypot(dx, dy) <= radius - edge),
            },
          ];
        }),
      );
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.filter((c) => !c.clear)).toEqual([]);
  });
}
