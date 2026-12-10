import { expect, type Page, test } from "@playwright/test";
import { BASE } from "../e2e/base";
import { translate } from "../e2e/i18n";
import { ROUTES } from "../e2e/routes";
import { CYCLE_HISTORY, seedAppState } from "../e2e/seed";

// `just ts-shots` runs this: a full-page PNG of every route, plus two open states, at phone
// and desktop width, in light and dark, saved as shots/<name>-<width>-<scheme>.png. The same
// seeded history and fixed clock on every run, and no motion, so two runs on one host
// give byte-identical files to compare a change against.
const WIDTHS = [390, 1280];
const SCHEMES = ["light", "dark"] as const;

const STATES: [name: string, path: string, open?: (page: Page) => Promise<unknown>][] = [
  ...ROUTES.map((path): [string, string] => [
    path === BASE ? "index" : path.slice(BASE.length).replaceAll("/", "-"),
    path,
  ]),
  ["calendar-selected", "/calendar", (page) => page.getByRole("button", { name: /^April 14, 2026/ }).click()],
  [
    "insights",
    "/",
    (page) => page.getByRole("button", { name: translate("en", "today.cycleInsights"), exact: true }).click(),
  ],
];

for (const [name, path, open] of STATES) {
  for (const width of WIDTHS) {
    for (const colorScheme of SCHEMES) {
      test(`${name} at ${width} px, ${colorScheme}`, async ({ browser, baseURL }) => {
        const context = await browser.newContext({
          baseURL,
          colorScheme,
          reducedMotion: "reduce",
          viewport: { width, height: 900 },
        });
        const page = await context.newPage();
        await seedAppState(page, "en", {}, CYCLE_HISTORY);
        // A route that errors would otherwise be saved as a passing screenshot.
        expect((await page.goto(path))?.ok()).toBe(true);
        // The legal pages load their text in a lazy chunk; without this the page is still empty.
        await page.waitForLoadState("networkidle");
        await page.getByRole("main").waitFor();
        await open?.(page);
        await expect
          .poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length))
          .toBe(0);
        await page.screenshot({ fullPage: true, path: `shots/${name}-${width}-${colorScheme}.png` });
        await context.close();
      });
    }
  }
}
