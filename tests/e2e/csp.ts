import type { Page } from "@playwright/test";
import { BASE } from "./base";

// vite preview sends no headers, so apply the Content-Security-Policy from the
// built _headers file, the one the Cloudflare Worker serves, and fail on any violation.

export async function builtPolicy(page: Page) {
  const headersFile = await (await page.request.get(`${BASE}_headers`)).text();
  return { headersFile, policy: headersFile.match(/Content-Security-Policy:\s*(.+)/)?.[1] as string };
}

export async function servePolicy(page: Page, policy: string) {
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
