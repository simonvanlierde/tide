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
async function live(extra: Record<string, string> = {}, robotsTxt = robots) {
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    for (const [name, value] of [...block("/*"), ...(path.startsWith("/assets/") ? block("/assets/*") : [])]) {
      response.setHeader(name, value);
    }
    response.setHeader("server", "cloudflare");
    for (const [name, value] of Object.entries(extra)) response.setHeader(name, value);
    response.end(path === "/" ? '<script type="module" src="/assets/index-abc123.js"></script>' : robotsTxt);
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
  const result = await live({ "speculation-rules": '"/cdn-cgi/speculation"' });
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("/: unexpected header speculation-rules");
});

it("fails when a header from public/_headers changes", async () => {
  const result = await live({ "cache-control": "public, max-age=0, must-revalidate" });
  expect(result.code).toBe(1);
  expect(result.stderr).toMatch(/^\/assets\/index-abc123\.js: cache-control is "public, max-age=0/m);
  expect(result.stderr).not.toMatch(/^\/: cache-control/m);
});

it("fails when robots.txt is not the repo's", async () => {
  const result = await live({}, `User-agent: *\nContent-Signal: search=yes\n\n${robots}`);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("/robots.txt differs from public/robots.txt");
});
