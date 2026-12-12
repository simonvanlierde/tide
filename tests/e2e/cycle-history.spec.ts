import { expect, test } from "@playwright/test";
import { MISSED_LOG_HISTORY, readStored, seedAppState } from "./seed";

test("a cycle start opens its calendar month and Back returns to the history row", async ({ page }) => {
  await seedAppState(page, "en", {}, MISSED_LOG_HISTORY);
  await page.goto("/");
  const insights = page.getByRole("button", { name: "Cycle insights" });
  await insights.click();
  const start = page.getByRole("link", { name: "Open February 2, 2026 in Calendar" });
  const incomplete = page.getByRole("checkbox", { name: "Incomplete cycle starting February 2, 2026" });
  await expect(incomplete).toHaveAccessibleDescription(/About twice your usual length/);
  await expect(incomplete).not.toBeChecked();
  await expect(start).toHaveAttribute("href", "/calendar");

  await start.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/calendar$/);
  expect(JSON.stringify(await page.evaluate(() => window.history.state))).not.toContain("2026-02-02");
  await expect(page.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "February 2026", exact: true })).toBeVisible();
  const firstDay = page.getByRole("button", { name: /^February 2, 2026/ });
  await expect(firstDay).toBeFocused();
  await expect(firstDay).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".day-editor")).toHaveCount(0);
  const allowsBrowserBack = await firstDay.evaluate((day) =>
    day.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, cancelable: true, bubbles: true }),
    ),
  );
  expect(allowsBrowserBack).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: /^February 3, 2026/ })).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(page.getByRole("button", { name: "March 2026", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^March 30, 2026/ })).toHaveClass(/is-logged/);
  await page.keyboard.press("PageDown");
  await expect(page.getByRole("button", { name: "April 2026", exact: true })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("dialog", { name: "Cycle insights" })).toBeVisible();
  await expect(start).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(incomplete).toBeFocused();
  await expect(incomplete).not.toBeChecked();
  await page.keyboard.press("Space");
  await expect(incomplete).toBeChecked();
  expect((await readStored(page)).intensityByDay).toEqual(MISSED_LOG_HISTORY);
  await page.keyboard.press("Escape");
  await expect(insights).toBeFocused();

  await page.goForward();
  await expect(firstDay).toBeFocused();
  await page.goBack();
  await expect(insights).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a fresh Calendar load has no date from Cycle history", async ({ page }) => {
  await seedAppState(page, "en", {}, MISSED_LOG_HISTORY);
  await page.goto("/");
  await page.getByRole("button", { name: "Cycle insights" }).click();
  await page.getByRole("link", { name: "Open February 2, 2026 in Calendar" }).click();
  await expect(page.getByRole("button", { name: "February 2026", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "April 2026", exact: true })).toBeVisible();
});
test("deleting the history also forgets the date opened in Calendar", async ({ page }) => {
  await seedAppState(page, "en", {}, MISSED_LOG_HISTORY);
  await page.goto("/");
  await page.getByRole("button", { name: "Cycle insights" }).click();
  await page.getByRole("link", { name: "Open February 2, 2026 in Calendar" }).click();
  await expect(page.getByRole("button", { name: "February 2026", exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Delete all data" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete all data" }).click();
  expect((await readStored(page)).intensityByDay).toEqual({});

  await page.goBack();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole("button", { name: "April 2026", exact: true })).toBeVisible();
});

test("Back and Forward restore only the Today entry that opened a cycle", async ({ page }) => {
  await seedAppState(page, "en", {}, MISSED_LOG_HISTORY);
  await page.goto("/");
  await page.evaluate(() => {
    window.location.hash = "main";
  });
  await expect(page).toHaveURL(/\/#main$/);
  await page.getByRole("button", { name: "Cycle insights" }).click();
  const start = page.getByRole("link", { name: "Open February 2, 2026 in Calendar" });
  await start.click();
  await page.goBack();
  await expect(start).toBeFocused();

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goForward();
  await expect(start).toBeFocused();
});

test("the skip link keeps the month opened from Cycle History", async ({ page }) => {
  await seedAppState(page, "en", {}, MISSED_LOG_HISTORY);
  await page.goto("/");
  await page.getByRole("button", { name: "Cycle insights" }).click();
  await page.getByRole("link", { name: "Open February 2, 2026 in Calendar" }).click();
  await expect(page.getByRole("button", { name: "February 2026", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Skip to content" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page.getByRole("button", { name: "February 2026", exact: true })).toBeVisible();
});
