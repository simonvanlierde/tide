import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { ROUTES } from "./routes";
import { MISSED_LOG_HISTORY, readStored, seedAppState } from "./seed";

// WCAG 2.0, 2.1 and 2.2 at levels A and AA, plus axe's best-practice rules (landmarks,
// one h1). Any violation fails, whatever its impact.
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

// Open any overlay a route hides behind an interaction, so axe scans it too —
// the info popover on Today and the flow picker on the calendar. Static routes
// have nothing to open.
async function openOverlays(page: Page, path: string) {
  if (path === "/") {
    const triggers = page.locator(".info-popover__trigger");
    const count = await triggers.count();
    expect(count).toBeGreaterThan(0);
    // Independent <details> toggles — open them together.
    await Promise.all(Array.from({ length: count }, (_, i) => triggers.nth(i).click()));
  } else if (path === "/calendar") {
    // Open the shared dated editor with its bleeding controls.
    await page.locator(".calendar-grid__day.is-logged").first().click();
    await expect(page.getByRole("button", { name: /^close$/i })).toBeVisible();
  }
}

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();

  // One line per violation, then the selector of each element it hit. The
  // comparison is on the rule ids alone, so the diff stays short.
  const report = violations
    .map((v) => `${v.id} (${v.impact}): ${v.help}\n${v.nodes.map((n) => `  ${n.target.join(" ")}`).join("\n")}`)
    .join("\n");
  expect(
    violations.map((v) => v.id),
    report,
  ).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accessibility (${colorScheme})`, () => {
    test.use({ colorScheme });

    test("Calendar exposes cycle counts beside diary-only days", async ({ page }) => {
      await seedAppState(page, "en", {}, { "2026-04-14": "medium" });
      await page.goto("/calendar");
      await page.getByRole("button", { name: /^April 15, 2026/ }).click();
      await page.getByText("More details", { exact: true }).click();
      await page.getByRole("textbox", { name: "Note (optional)", exact: true }).fill("A quiet day.");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: /^April 15, 2026, Cycle day 2, Details$/ })).toBeVisible();
      await expectNoViolations(page);
      const cycleCount = page.locator(".calendar-grid__day.is-today + .calendar-grid__period-day");
      await cycleCount.scrollIntoViewIfNeeded();
      const badge = await cycleCount.boundingBox();
      expect(badge).not.toBeNull();
      if (!badge) throw new Error("Missing visible cycle count");
      await page.mouse.click(badge.x + badge.width / 2, badge.y + badge.height / 2);
      const note = page.getByRole("textbox", { name: "Note (optional)", exact: true });
      await expect(note).toBeVisible();
      await expect(note).toHaveValue("A quiet day.");
      expect((await readStored(page)).intensityByDay).toEqual({ "2026-04-14": "medium" });
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await expect(note).toHaveCount(0);
    });

    // A period that starts in March shows its last days in April's grid, as
    // neighbouring-month cells with a softened fill: their day numbers must still pass AA.
    test("Calendar keeps neighbouring-month logged days readable", async ({ page }) => {
      const days = ["2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02", "2026-04-03"];
      await seedAppState(page, "en", {}, Object.fromEntries(days.map((day) => [day, "medium"])));
      await page.goto("/calendar");
      await expect(page.locator(".calendar-grid__day.is-outside-month.is-logged")).toHaveCount(2);

      await expectNoViolations(page);
    });

    test("cycle insights with its sums has no WCAG A or AA or best-practice violations", async ({ page }) => {
      await seedAppState(page);
      await page.goto("/");
      await page.getByRole("button", { name: "Cycle insights" }).click();
      await page.getByText("How was this worked out?").click();
      await expect(page.getByRole("region", { name: "How was this worked out?" })).toBeVisible();
      await page.getByRole("dialog").evaluate(async (dialog) => {
        await Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished));
      });

      await expectNoViolations(page);
    });

    test("the missed-log hint in Cycle history has no violations", async ({ page }) => {
      await seedAppState(page, "en", {}, MISSED_LOG_HISTORY);
      await page.goto("/");
      await page.getByRole("button", { name: "Cycle insights" }).click();
      await expect(
        page.getByRole("checkbox", { name: "Incomplete cycle starting February 2, 2026" }),
      ).toHaveAccessibleDescription(/About twice your usual length/);
      await page.getByRole("dialog").evaluate(async (dialog) => {
        await Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished));
      });

      await expectNoViolations(page);
    });

    // The summary of another app's export shows before anything is added, and Cancel adds nothing.
    test("the import summary has no violations and Cancel keeps the data", async ({ page }) => {
      await seedAppState(page, "en");
      await page.goto("/settings");
      const before = await readStored(page);
      const clue = [
        { date: "2026-03-01", type: "period", value: { option: "heavy" } },
        { date: "2026-03-01", type: "pain", value: { option: "cramps" } },
        { date: "2026-02-30", type: "period", value: { option: "light" } },
      ];
      await page.getByLabel("Import data file", { exact: true }).setInputFiles({
        name: "measurements.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(clue)),
      });
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Not imported: pain (1).")).toBeVisible();
      await expect(dialog.getByText(/^Left out or shortened 1 period entry/)).toBeVisible();
      await dialog.evaluate(async (el) => {
        await Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished));
      });

      await expectNoViolations(page);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      expect(await readStored(page)).toEqual(before);
    });

    for (const path of ROUTES) {
      test(`${path} has no WCAG A or AA or best-practice violations`, async ({ page }) => {
        await seedAppState(page);

        await page.goto(path);
        await expect(page.getByRole("main")).toBeVisible();
        await expect(page.getByRole("navigation", { name: /primary navigation/i })).toBeVisible();
        // The legal pages' text arrives in its own chunk, after main.
        await expect(page.getByRole("heading", { level: 1 })).toBeAttached();

        await openOverlays(page, path);

        await expectNoViolations(page);
      });
    }
  });
}

// The arrow keys move the slider's value (a preview, nothing is saved), so it
// must not announce itself as read-only.
test("the dial slider is not read-only, and the arrow keys change its value", async ({ page }) => {
  await seedAppState(page, "en");
  await page.goto("/");
  const dial = page.getByRole("slider");
  await expect(dial).not.toHaveAttribute("aria-readonly", /.*/);
  const before = await dial.getAttribute("aria-valuenow");
  await dial.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(dial).not.toHaveAttribute("aria-valuenow", before ?? "");
  await page.keyboard.press("Escape");
  await expect(dial).toHaveAttribute("aria-valuenow", before ?? "");
});
