// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import { readFileSync } from "node:fs";
// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import process from "node:process";

// Fetches the live site and fails when a response carries a header that public/_headers does
// not set and Cloudflare does not add to every response, when a header from public/_headers is
// missing or different, or when /robots.txt is not public/robots.txt. A zone setting can add
// headers or rewrite robots.txt with no commit here; the e2e tests only see the build.
// Usage: node check-live-headers.mjs [origin], default https://tide.duinlab.nl.
const origin = process.argv[2] ?? "https://tide.duinlab.nl";

// Added by Cloudflare or HTTP itself. report-to and nel are Cloudflare's Network Error Logging,
// which docs/privacy.md describes.
const transport = new Set([
  "accept-ranges",
  "age",
  "alt-svc",
  "cf-cache-status",
  "cf-ray",
  "connection",
  "content-encoding",
  "content-length",
  "content-type",
  "date",
  "etag",
  "keep-alive",
  "last-modified",
  "nel",
  "report-to",
  "server",
  "transfer-encoding",
  "vary",
]);

// public/_headers: a path pattern on its own line, then indented `Name: value` lines.
const rules = [];
for (const line of readFileSync("public/_headers", "utf8").split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  if (/^\S/.test(line)) rules.push({ pattern: line.trim(), headers: new Map() });
  else {
    const [, name, value] = line.trim().match(/^([^:]+):\s*(.*)$/) ?? [];
    rules.at(-1)?.headers.set(name.toLowerCase(), value);
  }
}
// Cloudflare's Cache-Control where public/_headers sets none: the unhashed files must revalidate.
const expected = (path) =>
  new Map([
    ["cache-control", "public, max-age=0, must-revalidate"],
    ...rules
      .filter(({ pattern }) => (pattern.endsWith("*") ? path.startsWith(pattern.slice(0, -1)) : path === pattern))
      .flatMap(({ headers }) => [...headers]),
  ]);

const problems = [];
const check = (path, response) => {
  const want = expected(path);
  for (const [name, value] of want) {
    const got = response.headers.get(name);
    if (got !== value)
      problems.push(`${path}: ${name} is ${JSON.stringify(got)}, public/_headers sets ${JSON.stringify(value)}`);
  }
  for (const [name, value] of response.headers) {
    if (!(want.has(name) || transport.has(name))) problems.push(`${path}: unexpected header ${name}: ${value}`);
  }
};

const get = (path) => fetch(origin + path, { signal: AbortSignal.timeout(30_000) });

const home = await get("/");
check("/", home);
const script = (await home.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
if (script) {
  const asset = await get(script);
  check(script, asset);
  // The SPA fallback answers a missing asset with index.html, which would pass the header check.
  if (!(asset.ok && /javascript/.test(asset.headers.get("content-type") ?? ""))) {
    problems.push(`${script}: not a JavaScript response (${asset.status} ${asset.headers.get("content-type")})`);
  }
} else problems.push("/: no /assets/*.js script found in the page");
check("/sw.js", await get("/sw.js"));

// The legal pages are prerendered files. If the zone's HTML handling stops serving them, the SPA
// fallback answers with the app shell, whose canonical points at /.
for (const page of ["/privacy", "/accessibility"]) {
  const html = await (await get(page)).text();
  if (!new RegExp(`<link rel="canonical" href="[^"]*${page}"`).test(html)) {
    problems.push(`${page}: not the prerendered page (no canonical for ${page})`);
  }
}
const sitemap = await get("/sitemap.xml");
if (!(sitemap.ok && /xml/.test(sitemap.headers.get("content-type") ?? ""))) {
  problems.push(`/sitemap.xml: not an XML response (${sitemap.status} ${sitemap.headers.get("content-type")})`);
}

const robots = await (await get("/robots.txt")).text();
if (robots !== readFileSync("public/robots.txt", "utf8")) {
  problems.push(`/robots.txt differs from public/robots.txt. Served:\n${robots}`);
}

for (const problem of problems) process.stderr.write(`${problem}\n`);
process.exitCode = problems.length ? 1 : 0;
