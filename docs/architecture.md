# Architecture

Tide is a static React app with no backend. Vite builds it to `dist/`, and everything a user logs
stays in the browser's `localStorage`. [ADR 0001](adr/0001-local-first-no-backend.md) records why.

## Layers

I keep the cycle logic pure and away from React and the browser, so it can be tested as plain
functions. Dependencies point inward:

```mermaid
flowchart TD
  main["src/main.tsx"] --> app & state
  app["src/app<br/>shell, routing, legal pages"] --> features & state & ui
  app -- "recovery screen" --> data
  features["src/features/*<br/>today, calendar, diary, log, settings, reminders"] --> state & domain & ui & utils
  features -- "backup, import, calendar file" --> data
  state["src/state<br/>reducer, provider, selectors"] --> domain & data
  data["src/data<br/>storage, schema, transfer"] --> domain
  domain["src/domain<br/>cycle, flow, diary, reminders, backup, types"] --> utils["src/utils<br/>dates"]
  i18n["src/i18n<br/>compiled PO catalogs"]
  ui["src/ui<br/>icons, links, info popover"]
  state & features & domain & data --> i18n
```

- `src/domain`: pure cycle, flow, diary, reminder and backup-reminder logic, with no React, storage or browser APIs.
- `src/data`: the only code that reads and writes `localStorage`, plus the backup, import and
  calendar files.
- `src/state`: the reducer and selectors in `core.ts`, and the React provider that holds the state.
- `src/app`: the app shell and routing by pathname (`/`, `/calendar`, `/settings` and the legal pages).
- `src/features`: one folder per screen or flow.
- `src/i18n`: Lingui PO catalogs, one per locale, each compiled into its own lazy chunk.
- `src/ui`, `src/styles` and `src/utils`: shared controls, styles and date helpers. `src/features` may not
  import `src/app`; a Biome rule in `biome.json` enforces it.
- `src/utils/date.ts` imports the `IsoDate` type from `src/domain/types.ts`. The import is type-only,
  so the build has no cycle.

## Translations

`src/state/provider.tsx` binds `useT()` to the language saved in the app state. Each locale has
its own Lingui instance, so rendering text in another language can't switch the active screen.
The provider loads a catalog when its language is first used and shows the previous language until it
arrives. Dates use `Intl` with the resolved language. The service worker precaches every catalog chunk
and the forecast explainer's lazy chunk, so every language works offline.
[Development](../DEVELOPMENT.md#translations) has the editing rules and commands, and
[ADR 0002](adr/0002-lingui-catalogs.md) and [ADR 0003](adr/0003-lazy-locale-catalogs.md) record the choice.

## Data flow

1. On start, `AppStateProvider` (`src/state/provider.tsx`) loads the saved state through
   `loadStoredState` in `src/data/storage.ts`. `normalizeAppState` in `src/data/schema.ts` checks
   every field and fills defaults. A blob it had to change is kept under a backup key first.
   If that backup cannot be saved, the recovery screen offers the original data as a download
   and prevents a normalized save from overwriting it.
   The current key is `tide.period-tracker.state.v1`. When absent, Tide first copies the raw
   legacy value from `tide.period-tracker.state`; a failed copy opens recovery without changing the source.
   Later writes to the legacy key are ignored. This keeps older tabs from stripping newer fields
   or repeatedly rewriting state between versions. The legacy value and its backup remain until
   **Delete all data**, which clears both generations and leaves current defaults to prevent reimport.
2. Screens dispatch actions to `appStateReducer` in `src/state/core.ts`. Each change is saved back
   to `localStorage`. A state written by a newer build is shown read-only and never saved over.
3. `selectForecast` passes the logged days to `forecast` in `src/domain/cycle.ts`, which works out
   the next period and, if the user turned it on, the fertile window.
   [How predictions work](predictions.md) has the rules and numbers.
4. Settings → Data uses `src/data/transfer.ts` to save a JSON backup and to read one back, and
   `src/data/otherApps.ts` to read Clue, Flo, drip and Mensinator exports. A Tide backup replaces the state, and
   includes daily symptoms, mood and notes. Bleeding days from another app are merged under
   the ones already logged; these imports leave daily details unchanged.
5. When another tab or the installed app saves, or the page comes back to the foreground, the
   provider reads storage again. It adopts the stored copy only when it differs from the one this
   window last read or wrote, so a save that failed is not undone on resume. A screen's change is
   applied to the newest stored copy, but edits made at the same moment are not merged: the last save wins.

Daily details are separate from bleeding logs, and the forecast reads bleeding history only.
A day without symptoms stores `null`; there is no separate "no symptoms" record.

`DayEditor` is the dated editor that Today and Calendar share. It combines `FlowGauge` and
`DiaryFields`; the [Log block](../DESIGN.md#log-block) in DESIGN.md says how it behaves.
A range log keeps its confirmation with Undo in memory only ([Calendar grid](../DESIGN.md#calendar-grid)).

## First-use guidance

Schema 5 adds two settings, `onboardingDismissed` and `calendarHelpDismissed`. A fresh install
starts both as false. An existing saved state without them loads with both set to true, so an
upgrade shows no introduction. The bump also makes an older tab open the newer state read-only.

Today's introduction replaces the empty dial until the user skips it, or logs a first bleeding day,
daily detail or import. Its fertility question changes only `showFertility`. The Calendar hint
closes once a bleeding day or range is logged there. Undo brings neither back.

Both flags stay on the device: backups omit them, and Delete all data resets them.

## Offline and hosting

`vite-plugin-pwa` (in `vite.config.ts`) writes the web app manifest and a service worker that
precaches the build, so the app works offline. A new version waits (no `skipWaiting`) until every window has closed or the person presses Reload in the "A new version is ready" notice (`UpdateNotice`), so an open page never loses the lazy chunks of the build it loaded. Reload runs `updateServiceWorker(true)`: it posts `SKIP_WAITING` and reloads once on `controllerchange`; nothing reloads on its own. The "update ready" flag lives in memory (`src/app/updateNotice.ts`). The page asks for a new worker when it becomes visible, at most once an hour, because an installed phone app is resumed rather than navigated. The manifest also lists a monochrome icon and screenshots for the install dialog; `just ts-pwa-assets` rewrites them.
The legal pages in `docs/` are Markdown, turned into HTML at build time by the `markdown` plugin
in the same file.
For search engines and browsers without JavaScript, `index.html` holds a short intro inside
`#root`, which the app's first render replaces. The `legal-page-files` plugin writes `privacy.html`
and `accessibility.html` from the built shell, each with its own title, canonical URL and text.
The service worker leaves those two files out and serves the app shell for every page.
`public/sitemap.xml` lists the three URLs.

Cloudflare hosts `dist/` with the headers in `public/_headers`.
[Deploy](../DEVELOPMENT.md#deploy) describes the Worker.
The Content-Security-Policy limits app requests to this origin. It also enforces Trusted Types, so a plain string never reaches `innerHTML` or a script URL. Cloudflare can also instruct the browser
to send network error reports, as the [privacy statement](privacy.md#what-our-host-sees) explains.

## Tests

Vitest tests in `tests/` follow the same layers, one folder each (plus `support` for helpers), with component tests for the
screens in `tests/ui`. On top sits a thin layer of Playwright tests in `tests/e2e`
against the production build: routing, data that survives a reload, accessibility, the CSP and a
smoke test of the PWA.
