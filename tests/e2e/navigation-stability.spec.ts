import { expect, type Locator, type Page, test } from "@playwright/test";
import { seedAppState } from "./seed";

async function backdropPixels(page: Page) {
  // Preserve each route's document height while sampling only its page ground.
  const hidden = await page.addStyleTag({ content: "body { visibility: hidden !important; }" });
  let screenshot: Buffer;
  try {
    screenshot = await page.screenshot();
  } finally {
    await hidden.evaluate((element) => element.parentNode?.removeChild(element));
  }
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas context unavailable");
    context.drawImage(image, 0, 0);
    return [100, 400, 700].map((y) => Array.from(context.getImageData(5, y, 1, 1).data));
  }, screenshot.toString("base64"));
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test(`${theme} ground and navigation stay fixed between routes at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await seedAppState(page, "en", { theme });
      await page.goto("/calendar");
      const nav = page.locator(".tab-bar");
      const initialBox = await nav.boundingBox();
      const initialGround = await backdropPixels(page);

      for (const route of ["/settings", "/", "/calendar"]) {
        await nav.locator(`a[href="${route}"]`).click();
        await expect(page).toHaveURL(new RegExp(`${route === "/" ? "/" : route}$`));
        await expect(nav).toBeVisible();
        expect(await nav.boundingBox()).toEqual(initialBox);
        expect(await backdropPixels(page)).toEqual(initialGround);
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        expect(await nav.boundingBox()).toEqual(initialBox);
        expect(await backdropPixels(page)).toEqual(initialGround);
      }
    });
  }
}

// Focus moves to main after a tab so screen readers hear the new screen; main is not a control, so no ring.
test("main takes focus without a ring after keyboard navigation", async ({ page }) => {
  await seedAppState(page, "en");
  await page.goto("/");
  await page.locator('.tab-bar a[href="/settings"]').focus();
  await page.keyboard.press("Enter");
  const main = page.getByRole("main");
  await expect(main).toBeFocused();
  expect(await main.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("none");
});

// The popover moves itself on "toggle", which fires after the click has returned, so a box read
// straight after the click can be the unplaced one, or none at all under load.
async function settledBox(popover: Locator) {
  await expect(popover).toBeVisible();
  let box = await popover.boundingBox();
  await expect
    .poll(async () => {
      const previous = JSON.stringify(box);
      await popover.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      box = await popover.boundingBox();
      return JSON.stringify(box) === previous;
    })
    .toBe(true);
  return box;
}

for (const theme of ["light", "dark"] as const) {
  test(`the phone tab bar is opaque and paints over an open popover in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 });
    await seedAppState(page, "en", { theme });
    await page.goto("/");
    const trigger = page.locator("#main .info-popover__trigger").first();
    const content = page.locator(".info-popover__content").first();
    await trigger.click();
    const height = (await settledBox(content))?.height ?? 0;
    await trigger.click();
    await expect(content).toBeHidden();
    // Scroll so the popover, opening downwards, ends just over the bar's centre.
    await trigger.evaluate((element, open) => {
      const tabs = document.querySelector(".tab-bar")?.getBoundingClientRect() as DOMRect;
      window.scrollBy(0, element.getBoundingClientRect().bottom + open - (tabs.top + tabs.height * 0.7));
    }, height);
    await trigger.click();
    const box = await settledBox(content);
    const bar = await page.locator(".tab-bar").boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan((bar?.y ?? 0) + (bar?.height ?? 0) / 2);
    const hit = await page.locator(".tab-bar").evaluate((tabs) => {
      const rect = tabs.getBoundingClientRect();
      return tabs.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    });
    expect(hit).toBe(true);
    expect(await page.locator(".tab-bar").evaluate((tabs) => getComputedStyle(tabs).backgroundColor)).toMatch(/^rgb\(/);
  });
}

test("the phone day editor sits on the tab bar's top edge with square bottom corners", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seedAppState(page, "en");
  await page.goto("/calendar");
  await page.getByRole("button", { name: /^April 14, 2026/ }).click();
  const sheet = page.locator(".day-editor");
  await expect(sheet).toHaveAttribute("data-floating", "true");
  const seat = await sheet.evaluate((element) => {
    const bar = document.querySelector(".tab-bar")?.getBoundingClientRect().top ?? 0;
    const style = getComputedStyle(element);
    return {
      gap: Math.round(bar - element.getBoundingClientRect().bottom),
      corners: [style.borderBottomLeftRadius, style.borderBottomRightRadius],
    };
  });
  expect(seat).toEqual({ gap: 0, corners: ["0px", "0px"] });
});
