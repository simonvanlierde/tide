// Checks on the build, gzipped, and on the committed PNG files. Run after `pnpm build`, with the build's
// assets folder as the argument (package.json's "budget" script passes it; the default is
// dist/assets).
//
// Ceiling: the largest file against MAX_GZIP_BYTES, and the files the service worker
// precaches taken together against MAX_PRECACHE_GZIP_BYTES. It is a backstop for many small steps
// adding up, not a measurement: keep it at least 25% above the build, never just above it.
// The largest file (the React chunk) measured 67,414 bytes and the precache 177,593 bytes
// when they were set.
// When a change goes over, find what grew first, then raise it in its own commit, back to
// 25% headroom.
//
// Growth: given the last main build's sizes in .bundle-sizes.base.json (CI downloads them),
// a change that grows the largest file or all JavaScript together by more than GROWTH_SHARE
// and GROWTH_MIN_BYTES fails, so a heavy dependency shows up in the pull request that adds
// it. The total catches growth in a lazy chunk, which the largest file misses.
// BUNDLE_GROWTH_OK=1 (CI sets it for the `bundle-growth` label) accepts the growth on
// purpose. Every run writes its sizes to .bundle-sizes.json.
//
// Images: each committed PNG against its ceiling in PNG_MAX_BYTES, about 25% above its size after
// pngquant (quality 90-100) and oxipng. `just og-card` and `ts-pwa-assets` write uncompressed
// files 2-4 times larger: compress those again, then set the ceiling for a new PNG the same way.
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { gzipSync } from "node:zlib";

const MAX_GZIP_BYTES = 83 * 1024;
const MAX_PRECACHE_GZIP_BYTES = 217 * 1024;
const PNG_MAX_BYTES = {
  "docs/og-ring.png": 55_000,
  "public/icons/icon-192.png": 8_500,
  "public/icons/icon-512.png": 23_000,
  "public/icons/icon-monochrome-512.png": 4_600,
  "public/og.png": 82_000,
  "public/screenshots/calendar-narrow.png": 64_500,
  "public/screenshots/today-narrow.png": 149_000,
  "public/screenshots/today-wide.png": 130_000,
};
const GROWTH_SHARE = 0.05;
const GROWTH_MIN_BYTES = 2_000;
const DIST_ASSETS_DIR = join(process.cwd(), process.argv[2] ?? join("dist", "assets"));
const DIST_DIR = dirname(DIST_ASSETS_DIR);

const jsAssets = readdirSync(DIST_ASSETS_DIR).filter((filename) => filename.endsWith(".js"));

if (jsAssets.length === 0) {
  throw new Error(`No built JavaScript assets found in ${DIST_ASSETS_DIR}`);
}

const assets = jsAssets.map((filename) => ({
  filename,
  gzipBytes: gzipSync(readFileSync(join(DIST_ASSETS_DIR, filename))).byteLength,
}));
const largestAsset = assets.sort((left, right) => right.gzipBytes - left.gzipBytes)[0];

const measured = {
  "largest file": largestAsset.gzipBytes,
  "all JavaScript": assets.reduce((sum, { gzipBytes }) => sum + gzipBytes, 0),
};
writeFileSync(".bundle-sizes.json", `${JSON.stringify(measured, null, 2)}\n`);

// A missing base, or a corrupted one (empty, malformed or not an object), skips the growth check.
let base = null;
if (existsSync(".bundle-sizes.base.json")) {
  try {
    const parsed = JSON.parse(readFileSync(".bundle-sizes.base.json", "utf8"));
    if (parsed !== null && typeof parsed === "object") base = parsed;
  } catch {}
}
const hasBase = base !== null;
base ??= {};
const rows = Object.entries(measured).map(([label, bytes]) => {
  const grown = base[label] === undefined ? 0 : bytes - base[label];
  const over = grown > Math.max(base[label] * GROWTH_SHARE, GROWTH_MIN_BYTES);
  const change = base[label] === undefined ? "-" : `${grown >= 0 ? "+" : ""}${grown} bytes`;
  return { label, bytes, change, over };
});
const table = [
  "| JavaScript, gzipped | Size | Change vs main |",
  "| --- | ---: | ---: |",
  ...rows.map(({ label, bytes, change, over }) => `| ${label} | ${bytes} bytes | ${change}${over ? " (over)" : ""} |`),
].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Bundle size\n\n${table}\n`);
}

if (largestAsset.gzipBytes > MAX_GZIP_BYTES) {
  throw new Error(
    `Bundle budget exceeded: ${largestAsset.filename} gzip size ${largestAsset.gzipBytes} bytes exceeds ${MAX_GZIP_BYTES} bytes`,
  );
}
console.log(
  `Bundle budget OK: ${largestAsset.filename} gzip size ${largestAsset.gzipBytes} bytes within ${MAX_GZIP_BYTES} bytes`,
);
// The precache is every file the service worker stores on first visit: all five
// catalogs, the lazy chunks, icons and styles.
const precached = [...readFileSync(join(DIST_DIR, "sw.js"), "utf8").matchAll(/url:"([^"]+)"/g)].map(
  (match) => match[1],
);
const precacheGzipBytes = precached.reduce(
  (total, url) => total + gzipSync(readFileSync(join(DIST_DIR, url))).byteLength,
  0,
);

if (precached.length === 0) {
  throw new Error("No precache entries found in dist/sw.js");
}

if (precacheGzipBytes > MAX_PRECACHE_GZIP_BYTES) {
  throw new Error(
    `Bundle budget exceeded: precache gzip size ${precacheGzipBytes} bytes exceeds ${MAX_PRECACHE_GZIP_BYTES} bytes`,
  );
}

console.log(
  `Precache budget OK: ${precached.length} files, gzip size ${precacheGzipBytes} bytes within ${MAX_PRECACHE_GZIP_BYTES} bytes`,
);

const pngs = [
  "docs/og-ring.png",
  ...readdirSync("public", { recursive: true })
    .filter((path) => path.endsWith(".png"))
    .map((path) => `public/${path}`),
];
const oversized = pngs.filter((path) => !(statSync(path).size <= PNG_MAX_BYTES[path]));
if (oversized.length > 0) {
  throw new Error(
    `PNG over its ceiling or without one: ${oversized.map((path) => `${path} ${statSync(path).size} bytes`).join(", ")}. Compress it with pngquant --quality=90-100 and oxipng, or add its ceiling to PNG_MAX_BYTES.`,
  );
}
console.log(`PNG sizes OK: ${pngs.length} files within their ceilings`);

// Every chunk the entry imports statically needs a preload link, or the browser finds it only
// after the entry has downloaded and parsed: one round trip late.
const html = readFileSync(join(DIST_DIR, "index.html"), "utf8");
const entry = html.match(/<script type="module"[^>]*src="\/assets\/([^"]+)"/)?.[1];
if (!entry) throw new Error("No module entry script found in dist/index.html");
const unpreloaded = [...readFileSync(join(DIST_ASSETS_DIR, entry), "utf8").matchAll(/from"\.\/([^"]+)"/g)]
  .map((match) => match[1])
  .filter((chunk) => !html.includes(`rel="modulepreload" crossorigin href="/assets/${chunk}"`));
if (unpreloaded.length > 0) {
  throw new Error(`dist/index.html has no modulepreload link for ${unpreloaded.join(", ")}, which ${entry} imports`);
}

if (!hasBase) {
  console.log("No readable .bundle-sizes.base.json, so no growth check.");
  process.exit(0);
}

const grownTooMuch = rows.filter(({ over }) => over).map(({ label }) => label);
if (grownTooMuch.length > 0 && process.env.BUNDLE_GROWTH_OK !== "1") {
  throw new Error(
    `Bundle growth: ${grownTooMuch.join(" and ")} grew by more than ${GROWTH_SHARE * 100}% and ${GROWTH_MIN_BYTES} bytes against main. Find what grew; if it is meant to, add the bundle-growth label to the pull request and re-run. If main's build for this pull request's base was still running, re-run once it finishes.`,
  );
}
