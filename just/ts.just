# Install node_modules, writing pnpm-lock.yaml if it is missing. CI uses --frozen-lockfile.
ts-sync:
    pnpm install

# What CI runs: lint and unused code, types, tests, build, bundle and page-weight budgets, dependency audit, licenses.
ts-check:
    pnpm run check
    pnpm run typecheck
    pnpm run coverage
    pnpm run build
    pnpm run budget
    pnpm run page-weight
    pnpm audit --prod --audit-level=moderate
    pnpm run licenses

# Fix what biome can fix, then format.
ts-fmt:
    pnpm run fix

# Tests with a coverage summary.
ts-cov:
    pnpm run coverage

# Tests only; extra arguments reach vitest (`just ts-test -t name`).
ts-test *args:
    pnpm i18n:compile
    pnpm exec vitest run {{ args }}

# Playwright against the production build: the accessibility and CSP specs.
# Install the browser once per machine: `pnpm exec playwright install chromium`.
ts-e2e *args:
    pnpm run test:e2e {{ args }}

# Rewrite the install assets in public/ (monochrome icon, manifest screenshots) from a fresh build.
ts-pwa-assets:
    PWA_ASSETS=1 SHOTS=1 pnpm exec playwright test --project=shots pwa-assets

# Screenshot every route, a selected calendar day and open Cycle insights at 390, 1280
# and 1440 px, light and dark, seeded and without motion, into the gitignored
# shots/ (`<name>-<width>-<scheme>.png`). Builds and serves the app like ts-e2e.
ts-shots:
    rm -rf ./shots
    SHOTS=1 pnpm exec playwright test --project shots
