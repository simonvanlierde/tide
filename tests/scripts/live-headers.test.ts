// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import { execFile } from "node:child_process";
// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import { readFileSync } from "node:fs";
// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import process from "node:process";
import { expect, it } from "vitest";

const headersFile = readFileSync("public/_headers", "utf8");
const block = (pattern: string): [string, string][] => {
  const body = headersFile.split(`${pattern}\n`)[1]?.split("\n\n")[0] ?? "";
  return [...body.matchAll(/^ {2}([^:]+): (.*)$/gm)].map((m) => [m[1] ?? "", m[2] ?? ""]);
};
const robots = readFileSync("public/robots.txt", "utf8");

// A stand-in for the live site that serves public/_headers as Cloudflare would, plus `extra`.
// `assetType` is the content type /assets/ answers with; the SPA fallback would send text/html.
async function live({
  extra = {} as Record<string, string>,
  robotsTxt = robots,
  assetType = "text/javascript",
  prerendered = true,
} = {}) {
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    const asset = path.startsWith("/assets/");
    for (const [name, value] of [...block("/*"), ...(asset ? block("/assets/*") : [])]) {
      response.setHeader(name, value);
    }
    response.setHeader("server", "cloudflare");
    if (!asset) response.setHeader("cache-control", "public, max-age=0, must-revalidate");
    response.setHeader("content-type", asset ? assetType : path === "/sitemap.xml" ? "text/xml" : "text/html");
    for (const [name, value] of Object.entries(extra)) response.setHeader(name, value);
    const legal = prerendered && (path === "/privacy" || path === "/accessibility");
    response.end(
      path === "/"
        ? '<script type="module" src="/assets/index-abc123.js"></script>'
        : legal
          ? `<link rel="canonical" href="https://tide.duinlab.nl${path}" />`
          : robotsTxt,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    return await new Promise<{ code: number; stderr: string }>((resolve) => {
      execFile(process.execPath, [".github/scripts/check-live-headers.mjs", origin], (error, _stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, stderr }),
      );
    });
  } finally {
    server.close();
  }
}

it("passes when the site serves exactly public/_headers and public/robots.txt", async () => {
  expect(await live()).toEqual({ code: 0, stderr: "" });
});

it("fails on a header the zone adds", async () => {
  const result = await live({ extra: { "speculation-rules": '"/cdn-cgi/speculation"' } });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("/: unexpected header speculation-rules");
});

it("fails when a header from public/_headers changes", async () => {
  const result = await live({ extra: { "cache-control": "no-store" } });
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/^\/assets\/index-abc123\.js: cache-control is "no-store"/m);
});

it("fails when an unhashed file loses the default revalidation", async () => {
  const result = await live({ extra: { "cache-control": "public, max-age=31536000, immutable" } });
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/^\/: cache-control is "public, max-age=31536000, immutable"/m);
  expect(result.stderr).toMatch(/^\/sw\.js: cache-control is/m);
});

it("fails when the asset it picked is not JavaScript", async () => {
  const result = await live({ assetType: "text/html" });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("/assets/index-abc123.js: not a JavaScript response");
});

it("fails when robots.txt is not the repo's", async () => {
  const result = await live({ robotsTxt: `User-agent: *\nContent-Signal: search=yes\n\n${robots}` });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("/robots.txt differs from public/robots.txt");
});

it("fails when a legal page falls back to the app shell", async () => {
  const result = await live({ prerendered: false });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("/privacy: not the prerendered page");
});
