import { expect, type Locator, type Page, test } from "@playwright/test";
import type { IsoDate } from "../../src/domain/types";
import { addDays } from "../../src/utils/date";
import { translate } from "./i18n";
import { findOverflow } from "./overflow";
import { CYCLE_HISTORY, openApp, seedAppState } from "./seed";

test.describe.configure({ mode: "parallel" });
test.use({ reducedMotion: "reduce" });

// Widths we commit to supporting, plus one short-height case for the fixed tab
// bar. 320x568 is the hard floor (iPhone SE 1st gen); 280 is the foldable
// cover-screen edge; 360/390 are the common Android/iPhone widths; 430 is the
// largest iPhone, just under the 460px shell.
const SIZES = [
  { name: "fold cover 280x720", width: 280, height: 720 },
  { name: "small 320x568", width: 320, height: 568 },
  { name: "android 360x800", width: 360, height: 800 },
  { name: "iphone 390x844", width: 390, height: 844 },
  { name: "pro max 430x932", width: 430, height: 932 },
  { name: "short 360x500", width: 360, height: 500 },
] as const;

const ROUTES = ["/", "/calendar", "/settings"] as const;

const medium = (days: string[]) => Object.fromEntries(days.map((day) => [day, "medium"]));

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator} not rendered`);
  return box;
}

// Four one-day period starts, cycles of 33, 27 and 31 days: the explainer
// then shows its longest lines, a range and a widened fertile window.
const VARIED_CYCLES = medium(["2026-01-10", "2026-02-12", "2026-03-11", "2026-04-11"]);

// The sums open from the insights sheet's closed disclosure and load in their own chunk.
async function openExplainer(page: Page) {
  await page.locator(".fact-list__more").first().click();
  await page.locator(".insights__how > summary").click();
  await page.locator(".insights__sums").waitFor();
}

// A period that ended ten days before today, so the dial is between periods.
const PAST_PERIOD = medium(["2026-04-01", "2026-04-02", "2026-04-03", "2026-04-04"]);

// Three finished four-day periods, then day 2 of the current one: the dial
// shows the learned period length under today's bleeding.
const fourDays = (start: IsoDate) => [0, 1, 2, 3].map((offset) => addDays(start, offset));
const LEARNED_BLEEDING = medium([
  ...fourDays("2026-01-20"),
  ...fourDays("2026-02-17"),
  ...fourDays("2026-03-17"),
  "2026-04-14",
  "2026-04-15",
]);
// Cycle day 37 on 04-15, eight days past a 28-day estimate. Further back and
// Tide stops estimating, so the dial would show its learning prompt instead.
const LATE_PERIOD = medium(["2026-03-10", "2026-03-11", "2026-03-12"]);

// Every screen, and every sheet, dialog and popover it can open, in the states
// that change what is on it. Each must fit at every size in every language.
// The seed has fertility estimates on; the screens whose words change when
// they are off (or not answered yet) run again in that state.
type Screen = {
  name: string;
  path: string;
  settings?: Record<string, unknown>;
  days?: Record<string, string>;
  open?: (page: Page) => Promise<unknown>;
};
const SCREENS: Screen[] = [
  { name: "today, logged", path: "/" },
  { name: "cycle insights sheet", path: "/", open: openExplainer },
  { name: "today, logged with a learned period length", path: "/", days: LEARNED_BLEEDING },
  { name: "today, period late", path: "/", days: LATE_PERIOD },
  { name: "today, nothing logged", path: "/", days: {} },
  {
    // The dial reads "Between periods" here, two lines in German.
    name: "today, fertility question, between periods",
    path: "/",
    settings: { showFertility: null },
    days: PAST_PERIOD,
  },
  {
    name: "today scrubbed, fertility off",
    path: "/",
    settings: { showFertility: false },
    days: PAST_PERIOD,
    open: async (page) => {
      await page.locator(".cycle-dial__frame").focus();
      await page.keyboard.press("ArrowLeft");
      // At rest the dial shows the estimate instead of a day number.
      await page.locator(".cycle-dial__day-row").waitFor();
    },
  },
  {
    name: "forecast explainer sheet",
    path: "/",
    days: VARIED_CYCLES,
    open: openExplainer,
  },
  {
    name: "forecast explainer sheet, default cycle, fertility off",
    path: "/",
    settings: { showFertility: false },
    open: openExplainer,
  },
  { name: "calendar", path: "/calendar" },
  {
    name: "calendar flow picker",
    path: "/calendar",
    open: async (page) => {
      await page.locator(".calendar-grid__day.is-logged").first().click();
      await page.locator(".day-editor__bleeding").waitFor();
    },
  },
  {
    name: "calendar, fertility off",
    path: "/calendar",
    settings: { showFertility: false },
  },
  {
    name: "calendar month picker",
    path: "/calendar",
    open: async (page) => {
      await page.locator(".calendar__month-button").click();
      await page.locator("#calendar-month-picker").waitFor();
    },
  },
  {
    name: "calendar past period",
    path: "/calendar",
    open: async (page) => {
      await page.locator(".calendar__actions > .calendar__action").click();
      await page.locator(".calendar__help[role=status]").waitFor();
    },
  },
  { name: "settings", path: "/settings" },
  {
    name: "settings delete dialog",
    path: "/settings",
    open: async (page) => {
      await page.locator(".text-action--danger").click();
      await page.getByRole("dialog").waitFor();
    },
  },
  {
    name: "settings import dialog",
    path: "/settings",
    open: async (page) => {
      // Picks a one-day Clue export, built in the page so no file is needed. The pain
      // entry and the impossible date fill the summary's skipped and unclear lines.
      await page.locator('input[type="file"]').evaluate((input: HTMLInputElement) => {
        const clue = [
          { date: "2026-03-01", type: "period", value: {} },
          { date: "2026-03-01", type: "pain", value: {} },
          { date: "2026-02-30", type: "period", value: {} },
        ];
        const files = new DataTransfer();
        files.items.add(
          new File([JSON.stringify(clue)], "measurements.json", {
            type: "application/json",
          }),
        );
        input.files = files.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      // The dialog opens only after the file is read and the importer chunk loads.
      await page.getByRole("dialog").waitFor();
    },
  },
];

// Every shipped language: German and French run longest ("Schmierblutung",
// "Exportieren"), and none of them may clip or overlap.
const LANGUAGES = ["en", "de", "fr", "nl", "es"] as const;

// A label that fits at 320 px fits wider too, so every language runs only at the two narrow
// widths. Wider sizes keep English and German, the longest, for layout that changes with width.
const languagesAt = (size: (typeof SIZES)[number]) => (size.width <= 320 ? LANGUAGES : (["en", "de"] as const));

// Headings, labels and button words. Their words break only at a soft
// hyphen between the parts of a compound ("Fruchtbarkeits-schätzungen"),
// never at a syllable the browser picks ("an-zeigen", "FER-TI-LITÉ"). Body
// text keeps the browser's hyphenation.
const LABELS = [
  "h1",
  "h2",
  "h3",
  "button",
  "label",
  "summary",
  "legend",
  "dt",
  ".settings-label",
  ".section-title",
  ".segmented__label",
  ".status-chip",
  ".tab-item__label",
  ".insights__stat-label",
  ".insights__regularity-label",
  ".flow-gauge__label",
  ".cycle-dial__day-label",
  ".cycle-dial__estimate",
  ".cycle-dial__next",
  ".cycle-dial__phase",
  ".app-header__title",
].join(", ");

// Every word part (a word, or the piece of a compound between soft or hard
// hyphens)
// in the matching elements whose first and last letters sit on different
// lines. Letters, not the whole part: Chromium hands a soft hyphen's rendered
// "-" to the letter after it, so a clean break at the hyphen would look split.
// Screen-reader-only text and the info button's hidden text are left out.
function splitWordParts(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((labels) => {
    const nodes = new Set<Node>();
    for (const label of labels) {
      const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.parentElement?.closest(".info-popover, .visually-hidden")) {
          nodes.add(node);
        }
      }
    }
    const lineOf = (node: Node, offset: number) => {
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      return [...range.getClientRects()].at(-1)?.top;
    };
    const split: string[] = [];
    for (const node of nodes) {
      for (const part of (node.textContent ?? "").matchAll(/[^\s\u00ad-]+/g)) {
        const last = part.index + part[0].length - 1;
        if (lineOf(node, part.index) !== lineOf(node, last)) {
          split.push(part[0]);
        }
      }
    }
    return split;
  });
}

// Opens every screen in turn in one page, each in a step named after it, and runs `check` there.
// A screen reseeds and reloads only when it needs other settings, days or path than the one
// before it, or that one opened a sheet. A test per screen would boot a page for each.
async function eachScreen(page: Page, language: string, check: (screen: Screen) => Promise<void>) {
  test.setTimeout(SCREENS.length * 10_000);
  for (const [index, screen] of SCREENS.entries()) {
    const previous = SCREENS[index - 1];
    await test.step(screen.name, async () => {
      const sameSeed = previous && previous.settings === screen.settings && previous.days === screen.days;
      if (!sameSeed) await seedAppState(page, language, screen.settings, screen.days);
      if (!sameSeed || previous?.path !== screen.path || previous.open) await openApp(page, screen.path);
      await screen.open?.(page);
      await check(screen);
    });
  }
}

for (const size of SIZES) {
  for (const language of languagesAt(size)) {
    test.describe(`${size.name} ${language} overflow`, () => {
      test.use({
        viewport: { width: size.width, height: size.height },
        // Keep every screen covered with motion at a narrow width and a long-label language.
        reducedMotion: size.width === 320 && language === "de" ? "no-preference" : "reduce",
      });

      // The document can fit while a word spills out of its own box: a flow
      // label running into its neighbour, or a clipped button. Soft, so one
      // failing screen still reports the others.
      test("every screen fits every element in its box and the viewport, words whole", async ({ page }) => {
        await eachScreen(page, language, async (screen) => {
          const overflowing = await findOverflow(page);
          const splitWords = await splitWordParts(page, LABELS);

          // Opening one info popover closes the others, so check each in turn.
          if (!screen.open) {
            const triggers = page.locator("#main .info-popover__trigger");
            for (let i = 0; i < (await triggers.count()); i++) {
              await triggers.nth(i).click();
              for (const found of await findOverflow(page)) {
                overflowing.push(`info popover ${i + 1}: ${found}`);
              }
              await page.keyboard.press("Escape");
            }
          }

          expect.soft(overflowing, screen.name).toEqual([]);
          expect.soft(splitWords, screen.name).toEqual([]);
        });
      });
    });
  }
}

for (const size of SIZES) {
  for (const language of languagesAt(size)) {
    test.describe(`${size.name} ${language}`, () => {
      test.use({ viewport: { width: size.width, height: size.height } });

      test.beforeEach(async ({ page }) => {
        await seedAppState(page, language);
      });

      for (const path of ROUTES) {
        test(`${path} keeps interactive content clear of the tab bar`, async ({ page }) => {
          await openApp(page, path);

          // Scroll to the very bottom, then check that nothing you can click in
          // <main> is left hidden behind the fixed tab bar (the padding under
          // .app-main must clear it). Measured lowest-first, not DOM order.
          const { maxBottom, tabTop } = await page.evaluate(() => {
            window.scrollTo(0, document.body.scrollHeight);
            const interactive = document.querySelectorAll(
              "#main a, #main button, #main input, #main summary, #main [tabindex]",
            );
            let lowest = 0;
            for (const el of interactive) {
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) continue;
              lowest = Math.max(lowest, rect.bottom);
            }
            const tab = document.querySelector(".tab-bar")?.getBoundingClientRect();
            return { maxBottom: lowest, tabTop: tab?.top ?? 0 };
          });

          expect(maxBottom).toBeGreaterThan(0);
          expect(maxBottom).toBeLessThanOrEqual(tabTop + 1);
        });
      }

      // The fertility status is a short label beside its heading; on a common
      // phone a second line reads as a sentence, not a status.
      if (size.width >= 360) {
        test("keeps the fertility status on one line", async ({ page }) => {
          await page.goto("/");
          const status = page.getByText(translate(language, "today.lowerToday"), { exact: true });
          const lines = await status.evaluate((span) => {
            const range = document.createRange();
            range.selectNodeContents(span);
            return range.getClientRects().length;
          });
          expect(lines).toBe(1);
        });
      }

      // A long headline shrinks to fit two lines. Nothing in the centre runs
      // into the ring, in any of the dial's resting states.
      for (const [state, days] of Object.entries({
        "bleeding, no learned length": undefined,
        "bleeding, learned length": LEARNED_BLEEDING,
        "between periods": PAST_PERIOD,
        late: LATE_PERIOD,
      })) {
        test(`keeps the dial's centre inside the disc, the headline on two lines at most: ${state}`, async ({
          page,
        }) => {
          await seedAppState(page, language, {}, days);
          await page.goto("/");
          const result = await page.locator(".cycle-dial__inner").evaluate((inner) => {
            const disc = inner.getBoundingClientRect();
            return [...inner.children].map((el) => {
              const range = document.createRange();
              range.selectNodeContents(el);
              // The rule has no text: measure the element itself.
              const box = el.textContent ? range.getBoundingClientRect() : el.getBoundingClientRect();
              const cx = disc.left + disc.width / 2;
              const cy = disc.top + disc.height / 2;
              // The text's farther top or bottom corner must sit inside the circle.
              const dy = Math.max(Math.abs(box.top - cy), Math.abs(box.bottom - cy));
              const dx = Math.max(Math.abs(box.left - cx), Math.abs(box.right - cx));
              const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
              return { className: el.className, lines, inside: Math.hypot(dx, dy) <= disc.width / 2 };
            });
          });
          expect(result.filter((item) => !item.inside)).toEqual([]);
          const headline = result.find((item) => item.className === "cycle-dial__estimate");
          expect(headline?.lines).toBeLessThanOrEqual(2);
        });
      }

      // The logged line's icon shares a row with its text, never one of its own.
      test("keeps the log icon beside its summary", async ({ page }) => {
        await page.goto("/");
        const beside = await page.locator(".log-action__summary").evaluate((button) => {
          const icon = (button.querySelector(".log-action__status-icon") as Element).getBoundingClientRect();
          const text = (button.querySelector("span:not(.log-action__hint)") as Element).getBoundingClientRect();
          return icon.bottom > text.top && icon.top < text.bottom && icon.right <= text.left;
        });
        expect(beside).toBe(true);
      });

      // "Change" reads as part of the logged line: right after the summary, or
      // under the start of its text, never pushed off to the far edge.
      test("keeps the change hint with its summary", async ({ page }) => {
        await page.goto("/");
        const gap = await page.locator(".log-action__summary").evaluate((button) => {
          const hint = (button.querySelector(".log-action__hint") as Element).getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(button.querySelector("span:not(.log-action__hint)")?.firstChild as Node);
          const lines = [...range.getClientRects()];
          const first = lines[0] as DOMRect;
          const last = lines.at(-1) as DOMRect;
          const inline = Math.abs(hint.top + hint.height / 2 - (last.top + last.height / 2)) < 4;
          return inline ? hint.left - last.right : Math.abs(hint.left - first.left);
        });
        expect(gap).toBeLessThan(12);
      });

      // Export and Import stack rather than hyphenate: a word split over two
      // lines ("Expor-tieren") has one text rect per line.
      test("keeps the Export and Import labels on one line", async ({ page }) => {
        await page.goto("/settings");
        await expect(page.locator(".data-actions .button-label > span")).toHaveCount(2);
        const lines = await page.locator(".data-actions .button-label > span").evaluateAll((spans) =>
          spans.map((span) => {
            const range = document.createRange();
            range.selectNodeContents(span);
            return range.getClientRects().length;
          }),
        );
        expect(lines).toEqual([1, 1]);
      });

      // The switch stays level with the first line of its label; a long label
      // wraps beside it instead of pushing it onto a line of its own.
      test("keeps each switch on the first line of its label", async ({ page }) => {
        await page.goto("/settings");
        await expect(page.locator(".settings-row:has(.switch)").first()).toBeVisible();
        const rows = await page.locator(".settings-row:has(.switch)").evaluateAll((list) =>
          list.map((row) => {
            const text = row.querySelector(".settings-label > span") as Element;
            const range = document.createRange();
            range.selectNodeContents(text);
            const first = range.getClientRects()[0];
            const knob = (row.querySelector(".switch") as Element).getBoundingClientRect();
            return {
              label: text.textContent,
              level: first !== undefined && knob.top < first.bottom && knob.bottom > first.top,
            };
          }),
        );
        expect(rows.length).toBeGreaterThan(0);
        expect(rows).toEqual(rows.map(({ label }) => ({ label, level: true })));
      });

      test("settings tab stays reachable", async ({ page }) => {
        await page.goto("/settings");
        await expect(page.locator('.tab-bar a[href="/settings"]')).toBeInViewport();
      });
    });
  }
}

// DESIGN.md's smallest text is --text-xs (0.7rem = 11.2 px). The dial scales
// its lines with its own width, which a short phone shrinks, so they are floored.
for (const language of ["en", "de"] as const) {
  test.describe(`dial text floor 320x568 ${language}`, () => {
    test.use({ viewport: { width: 320, height: 568 } });

    for (const [state, days] of Object.entries({
      "bleeding, learned length": LEARNED_BLEEDING,
      "between periods": PAST_PERIOD,
      late: LATE_PERIOD,
      "nothing logged": {},
    })) {
      test(`keeps every line in the dial at 11.2 px or more: ${state}`, async ({ page }) => {
        await seedAppState(page, language, {}, days);
        await page.goto("/");
        const sizes = await page
          .locator(".cycle-dial__inner")
          .evaluate((inner) =>
            [inner, ...inner.querySelectorAll("*")]
              .filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent?.trim()))
              .map((el) => ({ className: el.className, px: Number.parseFloat(getComputedStyle(el).fontSize) })),
          );
        expect(sizes.length).toBeGreaterThan(0);
        expect(sizes.filter(({ px }) => px < 11.2)).toEqual([]);
      });
    }
  });
}

test.describe("theme segmented control", () => {
  async function labelWidth(page: import("@playwright/test").Page) {
    await page.goto("/settings");
    const label = page.locator(".segmented__label").first();
    await expect(label).toBeAttached();
    const box = await label.boundingBox();
    return box?.width ?? 0;
  }

  async function isStacked(page: import("@playwright/test").Page) {
    const label = await boxOf(page.locator("#theme-label"));
    const control = await boxOf(page.locator(".theme-field .segmented"));
    return control.y >= label.y + label.height;
  }

  test("stacks under its label on very narrow viewports, words intact", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await labelWidth(page)).toBeGreaterThan(10);
    expect(await isStacked(page)).toBe(true);
  });

  test("keeps its label visible beside the control on wide shells", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/settings");
    const label = await boxOf(page.locator("#theme-label"));
    const control = await boxOf(page.locator(".theme-field .segmented"));
    // A zero-width label means it collapsed and its text is under the control.
    expect(label.width).toBeGreaterThan(20);
    expect(label.x).toBeLessThan(control.x);
    expect(label.x + label.width).toBeLessThanOrEqual(control.x + 1);
  });

  test("sits beside its label once the shell is wide enough", async ({ page }) => {
    // Side by side only while the shell (the container) is wider than 448px:
    // the full 460px shell, not a phone.
    await page.setViewportSize({ width: 460, height: 780 });
    expect(await labelWidth(page)).toBeGreaterThan(10);
    expect(await isStacked(page)).toBe(false);
  });
});

// From 56em the shell widens and the tabs become a rail on its left; Today and Calendar take two columns.
const DESKTOP = [
  { name: "laptop 1280x800", width: 1280, height: 800 },
  { name: "desktop 1440x900", width: 1440, height: 900 },
] as const;

// Tab stops inside main, in Tab order, each marked 0 for the left column and 1 for the right.
function columnsInTabOrder(page: Page, side: string) {
  return page.evaluate((side) => {
    const column = document.querySelector(side);
    if (!column) throw new Error(`${side} not rendered`);
    const split = column.getBoundingClientRect().left;
    return [
      ...document.querySelectorAll<HTMLElement>("#main a, #main button, #main input, #main summary, #main [tabindex]"),
    ]
      .filter((el) => el.tabIndex >= 0 && !el.closest("[inert], dialog:not([open])") && el.getClientRects().length > 0)
      .map((el) => (el.getBoundingClientRect().left >= split ? 1 : 0));
  }, side);
}

for (const size of DESKTOP) {
  test.describe(`${size.name} wide layout`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, reducedMotion: "reduce" });

    for (const language of ["en", "de"] as const) {
      test(`${language} every screen fits every element in its box and the viewport`, async ({ page }) => {
        await eachScreen(page, language, async (screen) => {
          expect.soft(await findOverflow(page), screen.name).toEqual([]);
          expect.soft(await splitWordParts(page, LABELS), screen.name).toEqual([]);
        });
      });
    }

    test("the tabs are a rail left of the content, marking the current screen", async ({ page }) => {
      await seedAppState(page, "en");
      await page.goto("/calendar");
      const nav = page.getByRole("navigation", { name: translate("en", "app.primaryNav") });
      const rail = await boxOf(nav);
      const main = await boxOf(page.getByRole("main"));
      expect(rail.x + rail.width).toBeLessThanOrEqual(main.x);
      expect(rail.y).toBeLessThan(main.y);
      await expect(nav.getByRole("link", { name: translate("en", "nav.calendar") })).toHaveAttribute(
        "aria-current",
        "page",
      );
    });

    test("the skip link moves past the rail into the content", async ({ page }) => {
      await seedAppState(page, "en");
      await page.goto("/");
      await expect(page.locator(".skip-link")).toBeAttached();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("main")).toBeFocused();
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.closest("main") !== null)).toBe(true);
    });

    test("Calendar shows the editor beside the month without scrolling", async ({ page }) => {
      await seedAppState(page, "en", {}, CYCLE_HISTORY);
      await page.goto("/calendar");
      await page.getByRole("button", { name: /^April 14, 2026/ }).click();
      const log = page.getByRole("button", { name: "Log bleeding", exact: true });
      await expect(log).toBeInViewport();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const month = await boxOf(page.locator(".calendar-swipe"));
      const editor = await boxOf(page.locator(".day-editor"));
      expect(editor.x).toBeGreaterThan(month.x + month.width);
      const order = await columnsInTabOrder(page, ".calendar__side");
      expect(order).toContain(1);
      expect(order).toEqual([...order].sort());
    });

    test("Today puts the dial and log beside the fertility and insights card", async ({ page }) => {
      await seedAppState(page, "en");
      await page.goto("/");
      const dial = await boxOf(page.locator(".cycle-dial"));
      const facts = await boxOf(page.locator(".fact-list"));
      expect(facts.x).toBeGreaterThan(dial.x + dial.width);
      expect(facts.y).toBeLessThan(dial.y + dial.height);
      const order = await columnsInTabOrder(page, ".today-screen__side");
      expect(order).toContain(1);
      expect(order).toEqual([...order].sort());
    });

    test("Settings stays one column", async ({ page }) => {
      await seedAppState(page, "en");
      await page.goto("/settings");
      const lefts = await page
        .locator(".utility-screen > :not(.visually-hidden)")
        .evaluateAll((cards) => new Set(cards.map((card) => Math.round(card.getBoundingClientRect().left))).size);
      expect(lefts).toBe(1);
    });
  });
}

// The rail's viewport query counts the scrollbar gutter and the columns' container query does not,
// so just above the breakpoint the rail must never show beside one stretched column.
test("a window just over the breakpoint shows the rail only with two columns", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 });
  await seedAppState(page, "en");
  await page.goto("/");
  const rail = await boxOf(page.locator(".tab-bar"));
  const main = await boxOf(page.getByRole("main"));
  const isRail = rail.x + rail.width <= main.x;
  const dial = await boxOf(page.locator(".cycle-dial"));
  const facts = await boxOf(page.locator(".fact-list"));
  const twoColumns = facts.x > dial.x + dial.width;
  expect({ isRail, twoColumns }).toEqual({ isRail: twoColumns, twoColumns });
});
