# Developing tide

How to set up the project, run its checks and look after it. [The README](README.md) is for the people who use it.
[CONTRIBUTING.md](.github/CONTRIBUTING.md) has the commit and sign-off rules.

## Set up

You need Node.js 26 or newer, [pnpm](https://pnpm.io) and [just](https://just.systems).

```sh
pnpm install
pnpm exec playwright install chromium   # once per machine, for the e2e tests
pnpm exec prek install                  # git hooks
pnpm dev                                # the app with live reload
```

## Check

| Command | What it does |
| --- | --- |
| `just check` | Biome and knip, types, tests, build, bundle and page-weight budgets and dependency audit. CI also runs `just ts-e2e` and the hooks |
| `just fmt` | Apply Biome's fixes and formatting |
| `just hooks` | Every git hook over the whole repo. It runs hooks the checks workflow skips, so it can fail where that workflow passes |
| `just ts-cov` | Tests with coverage and its thresholds |
| `just ts-e2e` | Playwright tests against the production build: flows, accessibility, CSP and layout |
| `just ts-shots` | Screenshots of every route, a selected calendar day and Cycle insights at 390, 1280 and 1440 px, in both themes, into `shots/`. Seeded and without motion, so two runs give identical files |
| `just ts-pwa-assets` | Rewrite the monochrome icon and install screenshots in `public/` |
| `just repo-settings` | Apply the rulesets, environments and repo settings (maintainers) |
| `pnpm build` | Production build to `dist/` |
| `pnpm benchmark` | Time the cycle model on long histories ([results](docs/performance.md)) |
| `pnpm backtest` | Score predictions on a public cycle dataset ([results](docs/backtest.md)) |
| `pnpm validate:sparse` | Stress-test predictions on synthetic sparse histories ([results](docs/sparse-history.md)) |

The repo follows the [project-templates](https://github.com/simonvanlierde/project-templates)
Copier template (`.copier-answers.yml`). `copier update` brings in its CI and tooling changes.
[Architecture](docs/architecture.md) describes the code layers and how data moves through them.

## Things that trip people up

- The test workers start with `--no-experimental-webstorage` (`vitest.config.ts`), so Node's own web storage stays out of the test DOM.
- The largest JS file in `dist/assets` must stay under 83 KiB gzip, and the files the service worker precaches under 217 KiB gzip in total (`scripts/checkBundleBudget.mjs`). Each budget is set about 25% above the build it was measured on. When a change goes over it, find what grew, then raise it back to 25% above the new size. On a pull request, CI also fails when the largest file or all JavaScript together grows more than 5% (and 2,000 bytes) against main's build; the `bundle-growth` label accepts growth that is meant. The same script fails when a committed PNG grows past its ceiling, which is what an uncompressed `just og-card` or `ts-pwa-assets` output does. `scripts/page-weight.mjs` caps each built page's first-visit weight at 200 kB gzip.
- The Content-Security-Policy in `public/_headers` allows no inline script. Code that must run before first paint goes in a file under `public/`, like `public/theme.js`.
- The CSP also enforces Trusted Types: `innerHTML`, a script's `src` and `importScripts` take only the output of a named policy, never a plain string. The `default` policy in `src/main.tsx` passes only `/sw.js`; `tide-legal` in `src/app/LegalPage.tsx` wraps the legal pages. A new HTML or script-URL sink needs its own policy, named in `trusted-types` in `public/_headers`.
- Dependency overrides live in `pnpm-workspace.yaml`, not `package.json`. Read the comment next to an override before you remove it.
- pnpm installs only releases at least a week old (`minimumReleaseAge`), and Dependabot waits a week too. If a fresh version won't install, pick an older one.
- New e2e tests seed storage explicitly (`tests/e2e/seed.ts`). The preview server never reuses a running one, and a cold build can take up to 180 s.
- The e2e preview server listens on port 4179. Set `E2E_PORT` to another port to run e2e in two worktrees at once.
- CI runs the Chromium e2e in the Playwright image that matches the `@playwright/test` version in the lockfile, so a Playwright bump needs no workflow edit.
- The core flows also run in WebKit, in `.github/workflows/webkit.yml`, which is not a required check. Locally: `pnpm exec playwright install webkit` once, then `WEBKIT=1 pnpm run test:e2e --project=webkit`. The spec list is the `webkit` project in `playwright.config.ts`.

## Accessibility checks

- Biome's `a11y` rules (`biome.json`) run in `just check`.
- `tests/e2e/a11y.spec.ts` runs [axe-core](https://github.com/dequelabs/axe-core) on every route in `tests/e2e/routes.ts`
  (Today, Calendar, Settings, Accessibility and Privacy), in both themes and with overlays open. It checks WCAG 2.0, 2.1 and 2.2 A and AA
  plus axe's best-practice rules, and fails on any violation.
- `tests/e2e/reflow.spec.ts` checks that no route scrolls sideways at 320 px, and at 320 × 256 px (400% zoom), with the day editor or a confirmation dialog open where a route has one.

The [self-assessment](docs/accessibility-assessment.md) covers what these checks can't.

## Translations

Tide ships five languages as Lingui 6 PO catalogs in `src/i18n/locales/`. Each compiles to its
own lazy chunk, and the app loads only the catalogs it needs. The forecast
explainer has its own catalogs in `src/features/today/locales/`.
[ADR 0002](docs/adr/0002-lingui-catalogs.md) records the choice and
[ADR 0003](docs/adr/0003-lazy-locale-catalogs.md) the loading.

- Edit each locale by hand, English included, and keep the explicit message IDs.
- Write plurals in ICU form: `{n, plural, one {...} other {...}}`.
- Don't run `lingui extract`. Some IDs are picked at runtime, so the catalogs are the source.
- Run `pnpm i18n:compile` after an edit, then restart the dev server. Dev, tests and builds also compile first.

The compiled `.mjs` files stay out of Git.

## Maintainer tasks

### Make a release

1. Set the version in `package.json` to `X.Y.Z` and commit it.
2. Run `just release X.Y.Z` to prepare the changelog commit.
3. Review the release. When the last review pass is clean, run `just review-stamp`. It commits
   `.github/release-review`, a hash of every file the review saw.
4. Merge the commits to `main`.
5. On up-to-date `main`, run `just release X.Y.Z` again to sign and push the tag.

The tag step refuses a `main` that changed after the review stamp, and a manifest version that
differs from the requested release. A fix merged after the review needs its own review and a new
stamp. [Publishing](https://github.com/simonvanlierde/project-templates/blob/main/docs/setup.md#publishing)
has the one-time setup.

### Social card

`public/og.png` is the 1200x630 image shown when someone shares the link. Its source is
[`og-card.html`](docs/og-card.html). The ring in it, `og-ring.png`, is the app's own cycle dial with
sample cycles. After you change the card or the dial, render both again. This needs Playwright Chromium.

```sh
pnpm og-card
```

### Deploy

Tide has no backend. `pnpm build` writes a static site to `dist/`, and any static host can serve
it as is. A fork needs nothing else.

[tide.duinlab.nl](https://tide.duinlab.nl) runs on a Cloudflare Worker that serves the build as
static assets, configured in [`wrangler.jsonc`](wrangler.jsonc). Every push to `main` deploys the
build the checks ran on. [`public/_headers`](public/_headers) sets the response headers, including
the Content-Security-Policy the e2e tests run under.
The weekly `live headers` workflow fetches the live site and fails on any header that file
doesn't set, or a `robots.txt` that isn't `public/robots.txt`. Cloudflare zone settings can add
either without a commit.

One-time setup, for production and previews:

1. Run `just repo-settings`. It creates the `production` and `preview` environments and limits `production` to `main`.
2. Add the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` to both environments, not to the repository.
   The token is a custom token with Account > Workers Scripts: Edit.
3. Give the Cloudflare account a workers.dev subdomain, if it has none yet.
4. Turn off Speed Brain and the managed robots.txt (AI Crawl Control) for the zone. The live header
   check fails on the header and the `robots.txt` they add.

Without the token, the deploy jobs skip with a notice.

To roll back, revert the commit on `main`, or re-run an earlier production job while its build
artifact still exists (7 days). The build you roll back to must read the stored schema.
Version 0.4.0 can't read the storage that 0.5.0 copies your data into, so a rollback to it shows
only the old copy, without later logs or diary entries. Export current data before a rollback.
[Upgrading an existing installation](docs/backups.md#upgrading-an-existing-installation) explains the copy and older tabs.

#### Pull request previews

Each open pull request that isn't a draft or from a bot gets its own Worker, `tide-pr-<number>`.
It deploys from the same `wrangler.jsonc` under that name. The Worker is deleted when the pull
request closes or turns back to draft
([how it works](https://github.com/simonvanlierde/project-templates/blob/main/docs/hosting.md#pull-request-previews)).
Previews are public: anyone with the address can open one.
