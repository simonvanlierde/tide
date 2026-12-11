# Interface

What a person, a script or an agent can rely on without reading the code: the URL
parameters the page reads and the data it serves.

## URL parameters

None. The app reads no query parameters. A `#fragment` scrolls to the element with that
id on first load (`src/app/App.tsx`), as a plain page would. The paths it answers are the
screens in `src/app/` and the legal pages listed in `src/ui/legalPages.ts`.

## Data endpoints

None. Tide keeps every record in the browser (`docs/adr/0001-local-first-no-backend.md`)
and serves no data files.
