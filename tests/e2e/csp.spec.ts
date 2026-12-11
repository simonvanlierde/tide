import { expect, type Page, test } from "@playwright/test";
import { BASE } from "./base";
import { ROUTES } from "./routes";
import { seedAppState } from "./seed";

// vite preview sends no headers, so apply the Content-Security-Policy from the
// built _headers file, the one the Cloudflare Worker serves, and fail on any violation.
// A service worker would answer later navigations from its cache, past the
// route that adds the header.
test.use({ serviceWorkers: "block" });

async function builtPolicy(page: Page) {
  const headersFile = await (await page.request.get(`${BASE}_headers`)).text();
  return { headersFile, policy: headersFile.match(/Content-Security-Policy:\s*(.+)/)?.[1] as string };
}

async function servePolicy(page: Page, policy: string) {
  // The context's route also covers the service worker's own requests, not just the page's.
  await page.context().route("**/*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": policy },
    });
  });
  const violations: string[] = [];
  await page.exposeFunction("reportViolation", (text: string) => violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      (window as unknown as { reportViolation: (t: string) => void }).reportViolation(
        `${event.violatedDirective} ${event.blockedURI}`,
      );
    });
  });
  return violations;
}

test("the built app runs under its own Content-Security-Policy", async ({ page }) => {
  const { headersFile, policy } = await builtPolicy(page);
  expect(policy).toContain("script-src 'self';");
  expect(policy).toContain("style-src 'self';");
  expect(policy.split("; ")).toContain("require-trusted-types-for 'script'");
  expect(policy.split("; ")).toContain("trusted-types tide-legal default");
  for (const name of [
    "X-Frame-Options",
    "X-Content-Type-Options",
    "Referrer-Policy",
    "Cross-Origin-Opener-Policy",
    "Cross-Origin-Resource-Policy",
    "Permissions-Policy",
    "Strict-Transport-Security",
  ]) {
    expect(headersFile, name).toMatch(new RegExp(`^\\s+${name}:`, "m"));
  }
  const violations = await servePolicy(page, policy);
  await seedAppState(page);

  for (const path of ROUTES) {
    const response = await page.goto(path);
    expect(response?.headers()["content-security-policy"]).toBe(policy);
    await expect(page.getByRole("main")).toBeVisible();
  }

  // Interactions that render dynamic content. Scrubbing the dial sets inline
  // transforms on its markers.
  await page.goto("/");
  const dial = page.getByRole("slider");
  await dial.focus();
  await page.keyboard.press("ArrowRight");
  await page.getByRole("button", { name: /cycle insights/i }).click();
  await page.keyboard.press("Escape");

  await page.goto("/calendar");
  await page.locator(".calendar-grid__day.is-logged").first().click();

  await page.goto("/settings");
  await page.getByRole("button", { name: /^dark$/i }).click();

  expect(violations).toEqual([]);

  // An inline <script> and an injected <style> are both reported, so the listener
  // works and the policy really blocks inline scripts and styles. The script comes in served
  // HTML: Trusted Types already stop one built in the DOM, and Chrome reports nothing then.
  await page.route("**/inline-script", (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "content-security-policy": policy },
      body: "<!doctype html><title>Inline script</title><script>void 0</script>",
    }),
  );
  await page.goto("/inline-script");
  await expect.poll(() => violations).toEqual([expect.stringMatching(/^script-src-elem inline/)]);
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "body { outline: 1px solid red; }";
    document.head.append(style);
  });
  await expect
    .poll(() => violations)
    .toEqual([expect.stringMatching(/^script-src-elem inline/), expect.stringMatching(/^style-src-elem inline/)]);
});

test("Trusted Types let the legal pages render and block other HTML and script URLs", async ({ page }) => {
  const { policy } = await builtPolicy(page);
  const violations = await servePolicy(page, policy);
  for (const [path, name] of [
    ["/accessibility", "Accessibility statement"],
    ["/privacy", "Privacy statement"],
  ] as const) {
    await page.goto(path);
    await expect(page.locator("article").getByRole("heading", { level: 1 })).toHaveText(name);
  }
  expect(violations).toEqual([]);

  // A plain string reaching an HTML or script URL sink throws, so enforcement is on and
  // the default policy lets through only the service worker's URL.
  const errors = await page.evaluate(() =>
    [
      () => {
        document.createElement("div").innerHTML = "<b>x</b>";
      },
      () => {
        document.createElement("script").src = "/theme.js";
      },
    ].map((sink) => {
      try {
        sink();
        return "no error";
      } catch (error) {
        return (error as Error).name;
      }
    }),
  );
  expect(errors).toEqual(["TypeError", "TypeError"]);
});

test.describe("with the service worker", () => {
  test.use({ serviceWorkers: "allow" });

  // The test above blocks the worker, so this one checks that the policy lets it register.
  test("the service worker registers under the policy", async ({ page }) => {
    const { policy } = await builtPolicy(page);
    const violations = await servePolicy(page, policy);
    await page.goto("/");
    // The worker loads its Workbox code with importScripts, which Trusted Types also guard:
    // if that fails it still activates, but caches nothing.
    const caches = await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      return window.caches.keys();
    });
    expect(caches).toEqual([expect.stringMatching(/^workbox-precache/)]);
    expect(violations).toEqual([]);
  });
});

test("the built headers pin HTTPS for this host only", async ({ page }) => {
  const headersFile = await (await page.request.get("/_headers")).text();
  expect(headersFile).toMatch(/^\s*Strict-Transport-Security: max-age=31536000$/m);
});

test("the built headers cache hashed assets for a year and nothing else", async ({ page }) => {
  const headersFile = await (await page.request.get("/_headers")).text();
  expect(headersFile).toMatch(/^\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable$/m);
  expect(headersFile.match(/Cache-Control/g)).toHaveLength(1);
});

test("the built headers turn off the browser features the app does not use", async ({ page }) => {
  const headersFile = await (await page.request.get("/_headers")).text();
  const features = headersFile.match(/Permissions-Policy:\s*(.+)/)?.[1]?.split(", ");
  expect(features).toEqual(
    expect.arrayContaining(["usb=()", "browsing-topics=()", "clipboard-read=()", "camera=()", "geolocation=()"]),
  );
});
