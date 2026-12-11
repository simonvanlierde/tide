import { expect, test } from "@playwright/test";
import { SUPPORTED_LANGUAGES, translate } from "./i18n";
import { openApp, seedAppState } from "./seed";

for (const [lang, width, theme, showFertility] of [
  ["en", 1280, "light", true],
  ["en", 390, "dark", false],
  ["de", 320, "dark", false],
] as const) {
  test(`data actions leave no blank feedback space (${lang}, ${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await seedAppState(page, lang, { showFertility, theme });
    await page.goto("/settings");
    for (const selector of [".data-actions", ".calendar-export__options"]) {
      const trailingSpace = await page.locator(selector).evaluate((el) => {
        const group = el.closest(".data-group");
        if (!group) throw new Error("data group missing");
        return group.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
      });
      expect(trailingSpace, selector).toBeLessThanOrEqual(12);
    }
    await page.getByRole("button", { name: new RegExp(`^${translate(lang, "settings.export")}`) }).click();
    await expect(page.getByRole("status").filter({ hasText: translate(lang, "settings.exportSuccess") })).toBeVisible();
    await expect(page.locator(".data-group").first().getByRole("status")).toBeVisible();
    await page.getByRole("button", { name: translate(lang, "settings.exportCalendar") }).click();
    await expect(page.locator(".data-group").nth(1).getByRole("status")).toBeVisible();
    await expect(page.locator(".data-group").first().getByRole("status")).toHaveCount(0);
  });
}

test("Export is disabled and says why when there is no history", async ({ page }) => {
  await seedAppState(page, "en", {}, {});
  await page.goto("/settings");
  const button = page.getByRole("button", { name: /^Export/ });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAccessibleDescription(translate("en", "settings.exportEmpty"));
  await expect(page.getByText(translate("en", "settings.exportEmpty"))).toBeVisible();
});

for (const lang of SUPPORTED_LANGUAGES.filter((l) => l !== "en")) {
  test(`the calendar button label stays whole and centred at 320px in ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await seedAppState(page, lang);
    await page.goto("/settings");
    const button = page.getByRole("button", { name: translate(lang, "settings.exportCalendar") });
    const m = await button.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const icon = el.querySelector(".button-icon")?.getBoundingClientRect();
      const text = el.querySelector(".button-label > span")?.getBoundingClientRect();
      if (!icon || !text) throw new Error("label parts missing");
      const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 20;
      return {
        lines: Math.round(text.height / line),
        // Content centred as one unit: equal air left and right of icon + text.
        skew: Math.abs(icon.left - box.left - (box.right - text.right)),
      };
    });
    expect(m.lines).toBe(1);
    expect(m.skew).toBeLessThan(20);
  });
}

test("the About chevrons line up with the first line of their row", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await seedAppState(page, "de");
  await openApp(page, "/settings");
  const rows = await page.locator(".link-rows .fact-list__more").evaluateAll((els) =>
    els.map((el) => {
      const icon = el.querySelector(".fact-list__more-icon")?.getBoundingClientRect();
      const row = el.getBoundingClientRect();
      const text = el.querySelector(".link-rows__text")?.getBoundingClientRect();
      if (!icon || !text) throw new Error("row parts missing");
      return { right: Math.round(row.right - icon.right), mid: icon.top + icon.height / 2 - text.top };
    }),
  );
  // Same inset on every row, and the icon level with the first text line (~14px), not the block middle.
  expect(new Set(rows.map((r) => r.right)).size).toBe(1);
  for (const r of rows) expect(r.mid).toBeLessThan(18);
});

// WCAG 2.1 relative luminance of an rgb()/rgba() string, alpha composited over `under`.
function luminance(color: string, under = [255, 255, 255]): number {
  const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  const mixed = [r, g, b].map((c, i) => (c ?? 0) * a + (under[i] ?? 0) * (1 - a));
  const [lr, lg, lb] = mixed.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (lr ?? 0) + 0.7152 * (lg ?? 0) + 0.0722 * (lb ?? 0);
}

for (const theme of ["light", "dark"] as const) {
  test(`the chosen segmented option stands out from its track (${theme})`, async ({ page }) => {
    await seedAppState(page, "en", { theme });
    await openApp(page, "/settings");
    const { track, indicator } = await page
      .locator(".segmented")
      .first()
      .evaluate((el) => {
        const active = el.querySelector(".segmented__option.is-active");
        if (!active) throw new Error("no active option");
        const style = getComputedStyle(active);
        // An inset ring is the indicator when there is one; otherwise the option's own fill.
        const ring = style.boxShadow.includes("inset") ? style.boxShadow.match(/rgba?\([^)]*\)/)?.[0] : undefined;
        return { track: getComputedStyle(el).backgroundColor, indicator: ring ?? style.backgroundColor };
      });
    const trackRgb = (track.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const [hi, lo] = [luminance(indicator, trackRgb), luminance(track)].sort((x, y) => y - x);
    expect(((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05)).toBeGreaterThanOrEqual(3);
  });
}

// Forced colours drop box-shadow, so the ring needs an outline in its place.
test("the chosen segmented option keeps a mark in forced colours", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await seedAppState(page, "en");
  await openApp(page, "/settings");
  const outline = await page
    .locator(".segmented .segmented__option.is-active")
    .first()
    .evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
    });
  expect(outline.style).toBe("solid");
  expect(outline.width).toBeGreaterThanOrEqual(2);
});

// A tap leaves :hover stuck on a touch screen, so a hover look there reads as a state.
test("every hover style applies only on devices that hover", async ({ page }) => {
  await seedAppState(page, "en");
  const ungated = new Set<string>();
  let hoverRules = 0;
  for (const path of ["/", "/calendar", "/settings", "/privacy"]) {
    await openApp(page, path);
    const found = await page.evaluate(() => {
      const out: { selector: string; gated: boolean }[] = [];
      const walk = (rules: CSSRuleList, gated: boolean) => {
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule && rule.selectorText.includes(":hover")) {
            out.push({ selector: rule.selectorText, gated });
          }
          if ("cssRules" in rule) {
            const hover = rule instanceof CSSMediaRule && rule.conditionText.includes("(hover: hover)");
            walk((rule as CSSGroupingRule).cssRules, gated || hover);
          }
        }
      };
      for (const sheet of document.styleSheets) walk(sheet.cssRules, false);
      return out;
    });
    hoverRules += found.length;
    for (const rule of found) if (!rule.gated) ungated.add(rule.selector);
  }
  expect(hoverRules).toBeGreaterThan(0);
  expect([...ungated]).toEqual([]);
});
