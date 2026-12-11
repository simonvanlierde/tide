import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { marked } from "marked";
import { defineConfig, type Plugin } from "vite";
import type { ManifestOptions } from "vite-plugin-pwa";
import { VitePWA } from "vite-plugin-pwa";
import { LEGAL_PAGES, legalPageTitle } from "./src/app/LegalPages";

// Platforms cache a preview by image URL, so the card URL carries the PNG's hash.
const ogVersion = createHash("sha256").update(readFileSync("public/og.png")).digest("hex").slice(0, 8);
const ogCardVersion: Plugin = {
  name: "og-card-version",
  transformIndexHtml: (html: string) => html.replace('/og.png"', `/og.png?v=${ogVersion}"`),
};

const manifest: Partial<ManifestOptions> = {
  name: "Tide",
  short_name: "Tide",
  description: "A private period tracker that keeps cycle data on this device.",
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone",
  theme_color: "#f5f9f9",
  background_color: "#f5f9f9",
  // The same artwork serves both purposes: the ring spans 68% of the width,
  // already inside the 80% circle that Android's mask shapes keep, so a padded
  // copy would only shrink it. Listed per purpose, since a combined
  // "any maskable" entry is discouraged.
  icons: [
    ...(["any", "maskable"] as const).flatMap((purpose) =>
      [192, 512].map((size) => ({
        src: `/icons/icon-${size}.png`,
        sizes: `${size}x${size}`,
        type: "image/png",
        purpose,
      })),
    ),
    // Silhouette on a transparent ground; the phone recolours it for themed icons.
    { src: "/icons/icon-monochrome-512.png", sizes: "512x512", type: "image/png", purpose: "monochrome" },
  ],
  // Not precached: the browser fetches these only for its install dialog. Rewrite them
  // with `just ts-pwa-assets`.
  screenshots: [
    {
      src: "/screenshots/today-narrow.png",
      sizes: "780x1688",
      type: "image/png",
      form_factor: "narrow",
      label: "Today: the cycle ring on day 5 of a period",
    },
    {
      src: "/screenshots/calendar-narrow.png",
      sizes: "780x1688",
      type: "image/png",
      form_factor: "narrow",
      label: "Calendar with logged and expected days",
    },
    {
      src: "/screenshots/today-wide.png",
      sizes: "1280x800",
      type: "image/png",
      form_factor: "wide",
      label: "Today: the cycle ring on day 5 of a period",
    },
  ],
  categories: ["health", "medical"],
};

function buildRevision(): string {
  try {
    const options = { encoding: "utf8", stdio: "pipe" } as const;
    execFileSync("git", ["ls-files", "--error-unmatch", "--", "package.json"], options);
    return execFileSync("git", ["describe", "--tags", "--always", "--dirty"], options).trim();
  } catch {
    return "unknown";
  }
}

const revision = buildRevision();

const versionFile = (): Plugin => ({
  name: "version-file",
  apply: "build",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.txt", source: `${revision}\n` });
  },
});

/**
 * Turns an imported .md file into its HTML at build time, so the pages in docs/
 * ship as HTML and no Markdown code reaches the browser. GitHub shows the same files.
 * HTML comments are notes for the author, so they are dropped before visitors see them.
 */
export const markdown = (): Plugin => ({
  name: "markdown-html",
  transform(code, id) {
    if (id.endsWith(".md")) {
      return { code: `export default ${JSON.stringify(markdownHtml(code))};`, map: null };
    }
  },
});

function markdownHtml(code: string) {
  // Strip until nothing changes: one pass over "<!<!---->---->" leaves a comment behind.
  let text = code;
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/<!--[\s\S]*?-->/g, "");
  }
  return marked.parse(text, { async: false });
}

type LegalPageFields = { title: string; description: string; url: string; text: string };
// The tags in index.html that a legal page's file replaces, and what with.
const LEGAL_PAGE_TAGS: [RegExp, (page: LegalPageFields) => string][] = [
  [/<title>[^<]*<\/title>/, ({ title }) => `<title>${title}</title>`],
  [/<meta property="og:title" content="[^"]*"/, ({ title }) => `<meta property="og:title" content="${title}"`],
  [/<meta name="description" content="[^"]*"/, ({ description: d }) => `<meta name="description" content="${d}"`],
  [
    /<meta property="og:description" content="[^"]*"/,
    ({ description: d }) => `<meta property="og:description" content="${d}"`,
  ],
  [/<link rel="canonical" href="[^"]*"/, ({ url }) => `<link rel="canonical" href="${url}"`],
  [/<meta property="og:url" content="[^"]*"/, ({ url }) => `<meta property="og:url" content="${url}"`],
  [
    /<main class="intro">[\s\S]*?<\/main>/,
    ({ text }) => `<main class="intro"><article class="legal-document">${text}</article></main>`,
  ],
];
const SITE_ORIGIN = /<link rel="canonical" href="([^"]+)\/"/;

/**
 * Writes privacy.html and accessibility.html beside index.html: the built shell with the page's
 * own title, description and canonical URL, and its text where index.html has the intro. Search
 * engines and browsers without JavaScript read that; the app then renders the page as usual.
 * The host serves /privacy from privacy.html; a privacy/index.html would redirect to /privacy/.
 */
const legalPageFiles = (): Plugin => ({
  name: "legal-page-files",
  apply: "build",
  writeBundle({ dir = "dist" }, bundle) {
    const index = bundle["index.html"];
    if (index?.type !== "asset") throw new Error("legal-page-files: no index.html in the build");
    const shell = index.source.toString();
    const origin = shell.match(SITE_ORIGIN)?.[1];
    if (!origin) throw new Error("legal-page-files: index.html has no canonical URL ending in /");
    for (const [path, { title, description }] of Object.entries(LEGAL_PAGES)) {
      const name = path.slice(1);
      const page = {
        title: legalPageTitle(title),
        description,
        url: `${origin}${path}`,
        text: markdownHtml(readFileSync(`docs/${name}.md`, "utf8")),
      };
      let html = shell;
      for (const [pattern, fill] of LEGAL_PAGE_TAGS) {
        // Fails the build when index.html no longer has the tag, instead of shipping the home page's.
        if (!pattern.test(html)) throw new Error(`legal-page-files: index.html has no match for ${pattern}`);
        html = html.replace(pattern, () => fill(page));
      }
      writeFileSync(join(dir, `${name}.html`), html);
    }
  },
});

export default defineConfig({
  build: {
    // Preload links let the browser fetch the entry's imports in parallel; every browser
    // the app supports has modulepreload, so the polyfill is dead weight in the budget.
    modulePreload: { polyfill: false },
    // React changes far less often than the app: its own chunk stays cached across deploys.
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] },
      },
    },
  },
  define: { "import.meta.env.VITE_BUILD_REVISION": JSON.stringify(revision) },
  plugins: [
    ogCardVersion,
    react(),
    markdown(),
    legalPageFiles(),
    versionFile(),
    VitePWA({
      // The manifest icons are precached on their own (includeManifestIcons).
      includeAssets: ["favicon.ico", "icons/icon.svg"],
      // "prompt" adds no skipWaiting: a new worker waits until every Tide window has closed,
      // so an open page never loses the previous build's lazy chunks. The app shows an
      // update notice with a Reload button (src/app/UpdateNotice.tsx).
      registerType: "prompt",
      // The service worker answers page loads with the app shell; security.txt
      // must still reach the network, or a browser shows the app instead.
      // clientsClaim only makes the first install control the page that registered it, so
      // the first visit already works offline; an update still waits (see registerType).
      // The Workbox runtime goes inside sw.js: the CSP's Trusted Types block the importScripts
      // call that would load it from a separate file, and the worker would then cache nothing.
      // The legal pages' own files are for visitors without the worker; with it, the app
      // shell renders them, so they stay out of the offline copy.
      workbox: {
        clientsClaim: true,
        navigateFallbackDenylist: [/^\/\.well-known\//],
        inlineWorkboxRuntime: true,
        globIgnores: ["**/node_modules/**/*", ...Object.keys(LEGAL_PAGES).map((path) => `${path.slice(1)}.html`)],
      },
      manifest,
    }),
  ],
});
