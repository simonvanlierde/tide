import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { BASE } from "./base";
import { LEGAL_LINKED_FROM } from "./routes";
import { openApp } from "./seed";

/**
 * The pages in docs/, as the app renders them, the links to them from every route in
 * LEGAL_LINKED_FROM, and each page's link back home.
 */

const PAGES = [
  [`${BASE}accessibility`, "Accessibility statement"],
  [`${BASE}privacy`, "Privacy statement"],
] as const;

for (const [href, name] of PAGES) {
  test(`${href} renders and gives an email contact`, async ({ page }) => {
    await page.goto(href);
    await expect(page).toHaveTitle(new RegExp(`^${name}`));
    const article = page.locator("article");
    await expect(article.getByRole("heading", { level: 1 })).toHaveText(name);
    await expect(article.getByRole("link", { name: /@/ }).first()).toHaveAttribute("href", /^mailto:.+@.+/);
  });
}

test("some route links the legal pages", () => {
  expect(LEGAL_LINKED_FROM.length).toBeGreaterThan(0);
});

for (const path of LEGAL_LINKED_FROM) {
  test(`${path} links every page`, async ({ page }) => {
    await page.goto(path);
    for (const [href, name] of PAGES) {
      const link = page.getByRole("link", { name, exact: true });
      await expect(link).toHaveAttribute("href", href);
      if (href === path) await expect(link).toHaveAttribute("aria-current", "page");
      else await expect(link).not.toHaveAttribute("aria-current");
    }
  });
}

// An installed app has no browser back button, so each page needs its own way home.
for (const [href] of PAGES) {
  test(`${href} links back home`, async ({ page }) => {
    await page.goto(href);
    await expect(page.locator(`a[href="${BASE}"]`).first()).toBeVisible();
  });
}

// One reading surface, one body colour: grey paragraphs between ink bullets read as two kinds of text.
for (const [href] of PAGES) {
  test(`${href} sets paragraphs and list items in one colour`, async ({ page }) => {
    // Past the static copy of the page, which the app removes before its own text loads.
    await openApp(page, href);
    const article = page.locator("article");
    await expect(article.locator("li").first()).toBeVisible();
    const colours = await article
      .locator("p, li")
      .evaluateAll((els) => [...new Set(els.map((el) => getComputedStyle(el).color))]);
    expect(colours).toHaveLength(1);
  });
}
// What a search engine or a browser without JavaScript reads: the built HTML, before the app runs.
// Each URL names itself as canonical, so the legal pages are not duplicates of the home page.
const ORIGIN = "https://tide.duinlab.nl";
const SERVED: [string, string][] = [
  [BASE, "Tide: private period tracker"],
  ...PAGES.map(([href, name]): [string, string] => [href, `${name} · Tide`]),
];

test("every built page has its own title, description and canonical", async ({ request }) => {
  const descriptions = new Set<string>();
  for (const [path, title] of SERVED) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain(`<title>${title}</title>`);
    expect(html, path).toContain(`<link rel="canonical" href="${ORIGIN}${path}" />`);
    expect(html, path).toContain(`<meta property="og:url" content="${ORIGIN}${path}" />`);
    descriptions.add(html.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? "");
  }
  expect([...descriptions].filter(Boolean)).toHaveLength(SERVED.length);
});

test("the sitemap lists every page", async ({ request }) => {
  const sitemap = await request.get(`${BASE}sitemap.xml`);
  expect(sitemap.headers()["content-type"]).toMatch(/^(application|text)\/xml/);
  const locs = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  expect(locs).toEqual(SERVED.map(([path]) => `${ORIGIN}${path}`));
  expect(await (await request.get(`${BASE}robots.txt`)).text()).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const [path, title] of SERVED) {
    test(`${path} shows its text`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveTitle(title);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    });
  }

  test(`${BASE} links the legal pages and the source code`, async ({ page }) => {
    await page.goto(BASE);
    for (const [href, name] of PAGES) await expect(page.getByRole("link", { name })).toHaveAttribute("href", href);
    await expect(page.getByRole("link", { name: /GitHub/ })).toHaveAttribute(
      "href",
      "https://github.com/simonvanlierde/tide",
    );
  });
});

// axe needs JavaScript, so these keep it on and stop the app's scripts instead.
for (const [path] of SERVED) {
  test(`${path} passes axe before the app runs`, async ({ page }) => {
    await page.route("**/assets/*.js", (route) => route.abort());
    await page.goto(path);
    await expect(page.locator(".intro h1")).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });
}

test("the app replaces the static text", async ({ page }) => {
  await page.goto(PAGES[1][0]);
  await expect(page.locator(".intro")).toHaveCount(0);
  await expect(page.locator("article").getByRole("heading", { level: 1 })).toHaveText(PAGES[1][1]);
});

// Every way off a legal page gives the tab its app title back, whether or not the page's
// own chunk has loaded yet.
const LEAVE = {
  "the Settings tab": (page: Page) => page.getByRole("navigation").getByRole("link", { name: "Settings" }).click(),
  "the back link": (page: Page) => page.getByRole("main").getByRole("link", { name: "Settings" }).click(),
  "history back": (page: Page) => page.goBack(),
};
for (const [way, leave] of Object.entries(LEAVE)) {
  test(`leaving a legal page by ${way} restores the app title`, async ({ page }) => {
    await page.goto(`${BASE}settings`);
    await page.getByRole("link", { name: PAGES[1][1], exact: true }).click();
    await expect(page).toHaveTitle(`${PAGES[1][1]} · Tide`);
    await leave(page);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page).toHaveTitle("Tide: private period tracker");
  });
}

test("a legal page opened by URL gives the app title back on the Settings tab", async ({ page }) => {
  await page.goto(PAGES[1][0]);
  await page.getByRole("navigation").getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page).toHaveTitle("Tide: private period tracker");
});
