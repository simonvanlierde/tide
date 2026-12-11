// index.html carries the same title; the e2e tests check that the two agree.
const APP_TITLE = "Tide: private period tracker";

// The pages rendered from docs/, by path. vite.config.ts also writes each one as a static
// HTML file with this title and description, for search engines and browsers without
// JavaScript. The title stays English, like the text.
const PAGES: Record<string, { title: string; description: string; labelKey: string }> = {
  "/privacy": {
    title: "Privacy statement",
    description:
      "What Tide stores, where, and how to delete it. Nothing you log is uploaded, and there are no accounts, cookies or analytics.",
    labelKey: "legal.privacy",
  },
  "/accessibility": {
    title: "Accessibility statement",
    description: "How accessible Tide is, what is still untested, how it is checked, and how to report a problem.",
    labelKey: "legal.accessibility",
  },
};

const TRAILING_SLASH = /\/$/;

function legalPage(pathname: string) {
  const path = pathname.replace(TRAILING_SLASH, "");
  const page = PAGES[path];
  return page ? { path, ...page } : undefined;
}

const legalPageTitle = (title: string) => `${title} · Tide`;

type LegalPageEntry = NonNullable<ReturnType<typeof legalPage>>;

export { APP_TITLE, type LegalPageEntry, legalPage, legalPageTitle, PAGES as LEGAL_PAGES };
