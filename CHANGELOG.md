# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.7.0] - 2026-12-12

### Added

- Calendar shows when your next period could start. The outlined days still show when Tide expects bleeding.
- Filter Calendar by a symptom or mood to find dates you logged it.
- Open a cycle's start date from Cycle history to review the corresponding month in Calendar.
- Import reads drip's CSV export: its bleeding days come in as light, medium or heavy, and
  spotting or bleeding drip excludes from its cycles comes in as spotting. Temperature, mucus,
  cervix and the other entries are listed as left out, and contraception answers are not read.
- In Cycle history, a cycle about twice as long as the ones before it now says so under its
  Incomplete box, in case a period log is missing. Tide never marks it for you, and the line goes
  away when you tick Incomplete.
- Import reads Mensinator's JSON export: its period days come in as bleeding days, at the level
  of its Heavy, Medium or Light flow symptom where one is logged. Other symptoms, ovulations and
  settings are listed as left out.

### Changed

- Each expected period in a calendar file now covers its whole range instead of one day, and its
  note says it is an estimate and names the most likely day. A new switch, "Remind me 2 days
  before", adds a reminder at 9:00 two days before the range starts. It is off by default and
  never applies to fertile windows.
- Every next-period estimate now has a range, shown on Today under the date ("Usually between
  Apr 25 and May 5") until the period is late, from your first logged period on. Its width depends on how many cycles you
  have logged, and widens when your cycles vary more. In a backtest on real cycles, about 8 in 10
  periods started inside it. "How was this worked out?" says where the width comes from.
- Tide now tells the browser to refuse any HTML or script address the app did not mark as its own
  (Trusted Types), which blocks a common kind of script injection.
- On a laptop or desktop screen, Tide uses the width: the tabs move to a rail on the left,
  Today puts the dial and logging beside the fertility and insights card, and Calendar shows
  the day you pick beside the month, so the editor never opens below the fold.
- On a phone, the Calendar day editor sits on the tab bar instead of floating just above it.
- With a keyboard or screen reader, the tabs now come before the screen's content, as they do on
  the wide layout.
- Search engines and browsers without JavaScript now get a page that says what Tide is. The
  privacy and accessibility statements are real pages with their own titles, and a sitemap lists
  all three. The browser tab reads "Tide: private period tracker".
- Browsers keep the app's script and style files for a year, so a visit without the offline
  copy loads them without asking the server again.
- On a phone whose browser can share the file (Safari on iPhone and iPad), Export and "Add to
  calendar" open the share sheet, so you can save the file in Files, a cloud drive or a chat instead
  of a downloads folder. Closing the sheet saves nothing and leaves the backup reminder as it was.
  Everywhere else the file still downloads.
- The site's `robots.txt` lets search and answer engines index Tide's pages and turns away
  crawlers that collect text for AI training.
- Updates download less: React is cached apart from the app, and the icons, install screenshots
  and link preview image are smaller.
- Tide works out the forecast faster for long histories. The median for a synthetic 20-year
  history fell from 12–16 ms to 3–5 ms in the [model benchmark](docs/performance.md#070-compared-with-060).
- The accessibility statement counts the ten-second Undo on Calendar as meeting WCAG's timing
  rule, since every logged day stays editable afterwards.
- Before adding days from Clue or Flo, the import dialog lists what it leaves out, such as pain
  or mood entries, and how many period entries it dropped or shortened because their date or
  length was unclear.

### Fixed

- In the app installed on an iPhone, the tab bar and the day editor no longer sit under the home
  indicator.
- After you move between screens with the keyboard, the screen no longer gets a black frame.
- Content no longer shows through the tab bar, and an info popover no longer covers it.
- In French, the screen title no longer runs into the "tide" wordmark on a narrow phone.
- At 400% zoom, or in a window under about 450 px tall, the dial on Today keeps a size its text fits
  in. Before, the forecast and its date ran out of the dial.
- The chosen option in Theme and the calendar count now has a teal ring, so you can tell which
  one is on, in dark mode too.
- On a touch screen, a button you tapped no longer keeps its hover colour, which could look like
  the selected state.
- On the calendar, the small cycle-day numbers sit inside the outline of an estimated day
  instead of on it.
- On Today, "Change" follows the logged summary instead of sitting on its own at the far right.
- The privacy and accessibility statements set paragraphs and lists in one colour, break fewer
  words with a hyphen on a phone, and spell the app's name Tide.
- If the app crashes, the recovery page keeps the app's column and name instead of filling the
  whole window.
- Export saves the original backup data when another tab has written it with a newer version of Tide.
  You can still export when this tab cannot show any of the newer entries.
- Importing a file with more than 20,000 logged days now stops at once with a message that the file
  is too large, instead of freezing the tab for seconds. A file over 5 MB gets the same message.
- Where two cycles in a Flo export overlap, a day keeps its heavier flow.
- In the calendar file, fertile windows for cycles shorter than 15 days now fall inside their own
  cycle, the same as in the app. Before, they could land in the previous cycle.
- In dark mode, logged days from the month before or after are readable again on the calendar:
  their fill is a lighter coral, so the day number passes contrast. The dial's expected period
  is now an outline only, not a brown smear.
- Settings no longer leaves empty space below backup and calendar controls when there is no message to show.
- When Tide can't save (storage full or blocked), switching to another app and back no longer undoes
  the changes it couldn't save, so you can still export a backup from Settings.
- With Tide open in two windows, a change in one no longer overwrites what the other saved a moment
  before. Adding days from another app keeps the latest entries. Restoring a Tide backup asks again
  for confirmation if the data it would replace has changed.
- Logging and undoing bleeding in one tab preserves days and flow levels already saved in another.
  Calendar exports use the latest dates, fertility choice and calendar ID.
- For a short cycle, the ovulation explanation now uses the same dates as the estimate.
- Coming back to Tide no longer re-reads and re-saves your whole history when nothing changed.
- Buttons and calendar text use their designed type again: the month name is bold, unselected
  tabs are muted, and days you can't log yet show a not-allowed cursor.
- The install screenshots show the finished cycle ring and headline, not a half-drawn ring, and
  the calendar screenshot shows cycle-day numbers. The link preview image shows the current ring
  with solid estimate lines and "Period in 12 days".
- Undoing a period you just logged, or removing your newest period, no longer makes the next
  calendar file add every expected period a second time.
- Adding Clue or Flo days before your first logged period, or restoring a backup of a different
  history, now starts a new set of calendar events, as the docs say. Before, the next calendar file
  could move your existing events to the wrong dates.
- Scrubbing the cycle ring onto today shows the same word as the ring at rest. Before, today
  could change its name under your finger, for example from "Ovulation phase" to "Fertile window"
  the day before ovulation.
- Before your first log, screen readers hear "Log your period to see a forecast." as Today's
  heading, the same as the screen shows, not "Cycle day unknown, Learning". The Cycle insights
  row appears once you have logged something.
- Until Tide has seen a full cycle, the cycle length shows "—" with "Typical: 28 days"; the period
  length does the same until your first period has ended.
- Screen readers name the bleeding group in the day editor after its date, and each info button
  and expandable section after what it holds.
- An unknown address, such as `/nope`, now changes to `/` and marks the Today tab as current.

## [0.6.0] - 2026-11-15

### Added

- When a new version of Tide has downloaded, a note at the top says so and offers Reload. Tide never
  reloads on its own, so nothing you are typing is lost. Resuming the installed app now also checks
  for a new version, at most once an hour.
- The day editor offers Undo for "Remove bleeding log", with the flow level you had chosen.
  It stays on screen only while that editor is open and on that day; nothing is stored for it.
- Installing Tide on Android shows screenshots in the install dialog, and the home-screen
  icon follows the themed-icon colours of your phone.

### Fixed

- In the "Replace your data?" and "Delete all data?" dialogs, saving a backup no longer moves the
  Cancel and confirm buttons. The "backup saved" note takes the place of the backup button.
- A new version of the app no longer replaces the one you have open. It takes over the next
  time you open Tide after closing it, so a page in use never fails to load a part of itself.
- Correcting a period's start date by up to a week no longer starts a new calendar link, so the
  next calendar export moves the old event instead of adding a second one.
- Past ovulation estimates for a very short cycle no longer fall before that cycle began.
- Settings: saving a backup or a calendar file no longer moves the buttons below the
  confirmation message.
- Settings: Export is greyed out, with "Nothing to export yet" under it, until you have
  logged something.
- Settings: the calendar button fits on one line at 320 px in German and Dutch ("Zum
  Kalender", "Naar agenda").
- Settings: the arrow on the About rows sits level with the page name.
- Typing a note no longer saves on every keystroke. It saves when you leave the field, tap
  a symptom or mood, switch day or close the page, so nothing you typed is lost.
- The day editor's button to undo a bleeding log reads "Remove bleeding log" in every
  language, and no longer states the opposite of the flow you just chose.
- The first-use card no longer ends in an empty band under "Fertility estimates".
- The first-use card now shows the import link after the backup sentence it belongs to.
- Settings: the warning before an import replaces your data names the days it will
  replace, says that details and notes go too, and puts "This cannot be undone" on its own
  line. The German text now names the import instead of opening with a formal pronoun
  that does not match the rest of the app.
- Settings: the delete dialog's button reads "Delete all data" instead of "Delete".
- Settings: theme, language and period-count options and switches are 44 px to tap, and
  "Delete all data" sits further from the calendar options above it.
- Settings: an info popover closes when you tab out of it, instead of staying open over the
  next control.
- Settings: the fertility help reads as two paragraphs in every language.
- Today: the dial no longer shows a faint square behind it after it draws in.
- Today: the dial's outline rails and day ticks now draw in with the ring
  instead of appearing after it.
- Calendar days are 44 px wide to tap on phones down to 320 px, up from 32 and 40.
- Calendar days ahead are no longer faded: they use a readable colour of their own, apart
  from the days of neighbouring months.
- "Log a past period" stays on one line on narrow phones in every language.
- The cycle-day key in the Calendar legend is outlined, so it no longer reads as part of
  "Ovulation".
- Screen readers read a Calendar day as its date, with the cycle day in each language's own
  word order, instead of "Edit" plus the date.
- Today: text in the dial no longer shrinks below the app's smallest text size on
  short phones.
- Today: screen readers no longer announce the dial as read-only, though the arrow
  keys preview other days.
- Restoring a backup whose logged days are malformed, such as `null`, a list or an unknown flow level, is refused. Before, it could replace your history with an empty one.
- A tab that was frozen in the background, or restored from the back-forward cache, now reloads your latest data when you return to it. Before, your next tap could overwrite days you logged in another tab.
- Restoring a backup keeps your calendar link when the backup has a future-dated day or no calendar link of its own, so the next calendar export no longer adds duplicate events.
- With a very short learned cycle, the fertility estimate no longer places ovulation before the current cycle started.

### Changed

- The app downloads only the language you use, about 12 kB (11%) less on the first visit.
  Other languages are stored for offline use after that, and switching works without a connection.

## [0.5.0] - 2026-11-12

Existing installations copy their data into separate browser storage automatically.
Reload older Tide tabs before logging more days: changes in those tabs after the copy will not reach the updated app.
See the [upgrade guide](docs/backups.md#upgrading-an-existing-installation) for recovery and deletion details.

### Added

- Record optional symptoms, mood and a short note for today or a past day,
  independently of bleeding. Daily details are included in backups
  and do not affect predictions.
- Today and Calendar share a dated editor for flow and optional daily details.
  Selecting a Calendar day opens it without logging bleeding. Notebook icons mark saved
  details, including diary-only days. Calendar also logs a whole period of up to 14 days at once, with Undo.
- A skippable introduction explains on-device storage, importing history, fertility choices
  and backups. It links to Calendar for periods that started earlier. Existing installations skip it.
- Import bleeding history from Clue or Flo without replacing days already logged in Tide.
  Settings previews the count and asks before adding the days.
- Save the next 3, 6 or 12 expected periods as a calendar file, with optional fertile windows.
  Events are private; the calendar account you add them to can store and sync them.
- [Cycle insights](docs/predictions.md) shows the latest 12 completed cycles in a chart and table.
  Mark incomplete cycles to exclude their lengths from estimates without deleting logged days.
- “How was this worked out?” explains the next-period date, recent variation and fertility estimates.
  [Backtest](docs/backtest.md) and [sparse-history results](docs/sparse-history.md) document the model’s limits.
- Today reminds you to download a backup after 60 days, with a one-week snooze.
  Reminder dates stay on this device and are omitted from backups.
- Privacy and accessibility pages work offline. A [backup guide](docs/backups.md) explains safe restores
  and the JSON format. The site also publishes security-contact details and link previews.
- Today's header shows today's date, so the next-period date has a day to count from.

### Changed

- Today puts the next-period estimate and logging first. Fertility estimates stay hidden
  until you choose to see them; their info popovers explain that they are not birth control.
- Logged days and estimates have distinct colours and outlines on the dial, calendar and legends.
  Fertile days are periwinkle and ovulation is gold. Optional dial motion respects reduced motion.
- Daily details save as you edit. Notes show a character count; optional symptoms and mood
  sit under “More details”. One close control replaces Done and ×; empty footer rows are removed.
  On phones, Today and Calendar use a bottom sheet with a visible date and close control;
  expanded details scroll inside it while the Calendar remains interactive.
  Range-log confirmations expire after ten seconds, pausing on hover or focus.
- All five languages use [Lingui PO catalogs](DEVELOPMENT.md#translations) bundled for offline switching.
  Wording and narrow-screen layouts are clearer in Dutch, German, French and Spanish.
- Calculating period duration for a twenty-year synthetic history fell from 4.47 to 1.33 ms
  against 0.4.0. [Predictor benchmarks](docs/performance.md) also record the added range-logging cost
  and measurement limits; the next-period prediction rule is unchanged.
- Tide requests persistent browser storage after a bleeding log. The crash screen can download
  the stored data exactly as saved, and reports errors in your chosen language.
- The dial reads in time order: today on top, then the next period. On a day with bleeding
  logged, "Period day 5" is the headline, with how long your periods usually last under it.
- Daily details no longer offer a separate **No symptoms** choice: leaving symptoms blank says
  the same. Backups that hold it still import, as no symptoms logged.
- Settings → Data opens with one line saying how many days are logged and that they stay on
  this device. Export shows when you last downloaded a backup and Import names the apps it
  reads. Each message appears under the action that caused it.
- Delete all data and a replacing import use a raspberry confirm button and offer
  "Download a backup first" inside the dialog. After a delete, Settings says "All data deleted."
- Shorter text across the app; the Data info popover is gone. In Cycle insights, "How was this
  worked out?" is a closed disclosure that also holds the prediction rules your sums don't show.
- The import error names the file types it accepts. German: "Allgemein", "Darstellung"
  and "Zum Kalender hinzufügen"; Dutch: "Aan agenda toevoegen".

### Fixed

- Backup failures appear inside Delete and Replace dialogs, where you can retry before continuing.
  Delete also offers a backup when you have daily details without bleeding logs.
- Today moves to the new date at midnight even if the device clock was corrected that evening.
- Older tabs, including 0.4.0, cannot erase newer records or repeatedly rewrite the updated app's data. Delete and import recheck concurrent
  changes; loading incomplete or unreadable data preserves a recovery copy.
- Blocked or full storage produces a warning with a way to export a backup.
  A failed import-reader download offers a retry instead of leaving the import unanswered.
- Calendar exports reset event identities when historical edits renumber cycles, so an existing
  event cannot move to another cycle. After changing older history, remove old calendar events manually.
- If a recovery backup cannot be saved, Tide preserves the original stored data and offers
  a raw download instead of overwriting it with an incomplete copy.
- An app left open overnight logs the current day. Future-dated logs do not affect estimates,
  history or past fertile windows. Backup filenames use your local date.
- Keyboard focus returns to the affected control after logging, removing and undoing days.
  Screen readers hear weekday names, notices and complete control labels.
- Calendar includes visible cycle-day counts in accessible names. Enlarged navigation labels
  wrap instead of pushing destinations offscreen on narrow phones.
- Switches have sufficient contrast in both themes. Flow levels, theme choices, insights and
  translated labels fit narrow phones and enlarged text without hiding behind the tabs.
- The background stays anchored to the viewport when switching between short and long screens.

### Security

- The Content-Security-Policy blocks inline styles and scripts. Other sites cannot embed Tide’s files,
  and browsers receive HTTPS-only instructions. Tide does not upload logged data.

## [0.4.0] - 2026-08-24

### Added

- Settings now has a "Delete all data" action, and both deleting and importing
  ask for confirmation first, naming how many logged days are at stake.
- Import and export now report what happened: a saved-backup confirmation, an
  imported-day count, and a readable error for an unusable file.
- Logging a day from the calendar can be undone straight from the confirmation.
- A crash now shows a recovery screen instead of a blank page.
- The build writes Content-Security-Policy and related security headers,
  hashing the inline theme script into the policy.

### Changed

- A one-tap log no longer assumes a flow level. It records that you bled, not
  how much; picking an intensity stays optional.
- Redesigned the Today screen around what matters first: a clear first-run
  state, a calm logged state, and explicit late-period wording.
- The calendar legend is now a caption, and the calendar shows a single series
  of day numbers.
- The type ramp, radii, and shadows are now tokens, so the screens share one
  scale.
- Layouts hold up in narrow shells, in the longer locales, and at 200% text.
- The language setting reads "Device language" instead of "System".

### Fixed

- An impossible date in a backup ("2023-02-29") is now rejected on import
  instead of rolling over into a day that never matches its own entry.
- Kept the theme label visible, and moved the privacy promise into the Data
  card where the data actually lives.

### Documented

- Added DESIGN.md and PRODUCT.md, and corrected the README's features and
  roadmap.

### Tested

- Added coverage for the confirmation dialogs, one-tap logging without a flow
  level, date validation, and the redesigned Today and calendar screens.

## [0.3.0] - 2026-07-06

### Added

- Forecasts now show learned multi-day periods across future cycles, with a
  fertile window that adapts to recent cycle variability.
- The Today screen now includes a cycle insights panel.
- GitHub issue templates, a pull request template, and contributing guidelines
  are now included.

### Changed

- Redesigned the Today cycle dial as an open gauge with a scrubbable predicted
  period preview.
- Calendar period-day numbers are now cycle-day numbers, and the History
  calendar repeats full predicted period spans into future cycles.
- Replaced the native month input with a custom History month and year picker.
- Refreshed the Settings information popovers, section layout, screenshots, and
  app styling.
- Period days are now derived from the daily flow-intensity map.
- Documentation now explains how local cycle predictions are calculated.
- Renamed the internal History feature to Calendar (module, components, CSS classes, and the `/history` route is now `/calendar`) to match the UI label.

### Fixed

- Fixed cycle math and calendar edge cases around ovulation markers, final
  logged periods, overdue cycle-day numbering, and dial scrubbing.

### Tested

- Added and updated coverage for predictions, forecasts, the redesigned dial,
  insights, settings, import migration, and history interactions.

## [0.2.1] - 2026-07-06

### Changed

- Reworked the About footer: version and source link as a pill, plus a
  copyright line.
- Shortened the About notes and slimmed the Data card spacing.
- Dependabot now uses a cooldown before opening update PRs.

## [0.2.0] - 2026-07-06

### Added

- Calendar logging is now one tap for empty days, with a follow-up picker for
  changing flow or removing a logged day.
- Calendar navigation now supports swiping between months, PageUp/PageDown
  keyboard shortcuts, and a Today highlight.
- Settings now include import/export controls for local JSON backups.
- Settings now include a toggle for showing or hiding period day numbers on the
  calendar.
- The README now shows both Today and Calendar screenshots, with light and dark
  variants.

### Changed

- Settings preferences were reorganized into a compact Preferences card with
  switches, a segmented theme control, and inline helper popovers.
- Calendar day labels now distinguish between logging empty days and editing
  logged days.
- Mobile layout and viewport handling were tightened for narrow and short
  screens.
- Dark theme flow colors were retuned so each intensity remains readable.

### Tested

- Added import/export parsing coverage.
- Added calendar interaction coverage for one-tap logging, picker focus,
  outside-click close, swipe navigation, PageUp/PageDown navigation, and hidden
  period day numbers.
- Added Playwright viewport coverage for narrow phones, fold cover widths, and
  short screens.

## [0.1.0] - 2026-07-06

First tagged release. Core cycle tracking is implemented, tested, and live at
[tide.duinlab.nl](https://tide.duinlab.nl).

### Added

- Log bleeding days with per-day intensity, added or removed with one tap.
- Tidal cycle dial on the Today screen showing the current day and phase, key
  cycle dates, and a scrub preview.
- Predictions: next period learned from history (28-day fallback), plus an
  approximate fertile window and ovulation estimate, with a toggle to hide
  fertility estimates.
- Log reminders: a dismissable one-tap prompt in the days around a predicted
  period.
- Calendar screen with per-day period numbers and ovulation / next-period
  markers.
- Installable, offline-capable PWA; all data stays on the device, with no
  accounts, network, or analytics.
- Theme toggle (system / light / dark) with AA contrast in both themes.
- About section in Settings linking to the source and showing the app version.

### Documented

- Architecture decision record for the local-first, no-backend design
  ([docs/adr/0001-local-first-no-backend.md](docs/adr/0001-local-first-no-backend.md)).

[Unreleased]: https://github.com/simonvanlierde/tide/compare/v0.7.0...HEAD
[0.7.0]: https://github.com/simonvanlierde/tide/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/simonvanlierde/tide/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/simonvanlierde/tide/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/simonvanlierde/tide/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/simonvanlierde/tide/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/simonvanlierde/tide/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/simonvanlierde/tide/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/simonvanlierde/tide/releases/tag/v0.1.0
