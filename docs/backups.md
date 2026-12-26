# Save and restore a Tide backup

A JSON backup preserves your logged history and preferences. Save the file outside browser storage, somewhere only you can access. On a phone whose browser can share the file (Safari on iPhone and iPad), Export opens the share sheet, so you can put the file in Files or a drive; otherwise it downloads.
The file contains sensitive health information in plain text. Tide does not encrypt it or send it to a server.

1. In **Settings → Data**, export a JSON backup. The filename is `tide-backup-YYYY-MM-DD.json`, using your local date.
2. Keep a copy outside the browser, such as a private folder on your device or removable storage.
3. Before restoring, export the current device's history too. Restoring has no undo.
4. Import the saved file. If any bleeding or diary history exists, confirm replacement; an empty history imports immediately.
5. Check known dates, diary-only entries and preferences after restoring. Keep both files until you have verified the result.

## Schema 5

[`backup-example.json`](backup-example.json) is a complete synthetic backup.
[`backup-v5.schema.json`](backup-v5.schema.json) is a JSON Schema (draft 2020-12) for schema 5, so another app can validate and
read a backup without Tide's code. Its stable address is
`https://raw.githubusercontent.com/simonvanlierde/tide/main/docs/backup-v5.schema.json`.
Each schema version keeps its own file, so a later version does not change this one. Versions before 5 have none: Tide migrates those backups on import.

A match alone does not guarantee a complete import. Tide also:

- checks that every date exists. Turn on date-format checking in your validator; ajv needs `ajv-formats` for this,
  and in its default strict mode does not compile the schema without a `date` format.
- counts the note limit in UTF-16 code units, where JSON Schema counts code points.
- refuses a file larger than 5,000,000 bytes.
- drops future dates, incomplete markers that do not start a completed cycle interval, empty diary entries and unknown settings.

Setting keys and values may grow within schema 5, so readers should ignore settings they do not know.

Run the example's export, parse and storage round trip, and the schema checks, with:

```sh
just ts-test tests/data/backup-contract.test.ts
```

The test uses the production download, restore parser and local-storage functions.
It checks every exported field, including diary-only days, incomplete-cycle markers and the calendar identity.

| Field | Meaning |
| --- | --- |
| `schemaVersion` | The format version, currently `5`. |
| `days` | Map from local calendar date to logged flow: `null`, `spotting`, `light`, `medium` or `heavy`. |
| `detailsByDay` | Independent diary entries keyed by local date, each with `symptoms`, `mood` and `note`. |
| `incompleteCycleStarts` | Starts of completed cycle intervals you marked incomplete. Those intervals do not contribute to prediction estimates. |
| `settings` | Preferences and calendar identity, listed below. |

Dates are exact `YYYY-MM-DD` calendar dates, without a time or timezone. Restore never shifts them between timezones.
A missing `days` key means no bleeding was logged on that date.
A `null` value means a period day was logged without choosing a flow level; it counts toward predictions.
`spotting` is a recorded flow level but does not start a predicted cycle.
Incomplete markers refer to cycle intervals, not arbitrary diary dates. Normalization removes markers whose interval no longer exists.

Diary entries do not require bleeding on the same date. Symptoms `null` means none logged. An empty list from an older backup loads as `null`.
Mood is `null`, `low`, `okay` or `good`. Notes preserve their text, including line breaks, up to 1,000 UTF-16 code units.
The supported symptom identifiers and validation contract live in [`src/domain/diary.ts`](../src/domain/diary.ts).
An entry with no symptoms logged, no mood and an empty note contains no diary data and is omitted on normalization.

### Settings

Backups include `showFertility` (unanswered `null`, `true` or `false`), `showCycleDayNumbers`, `theme`, `language` and `calendarId`.
`system` follows the restoring device's theme or language. A valid `calendarId` preserves the identity of exported calendar events across devices.

Backups omit `dismissedOn`, `lastBackupOn`, `backupReminderDismissedOn`, `onboardingDismissed` and `calendarHelpDismissed`.
The restore UI keeps the destination device's backup dates and Calendar guidance dismissal; the other reminder dismissal resets.
Importing completes the Today introduction on this device.
Exporting records a backup date on the exporting device, outside the file. Closing the share sheet without picking a place saves nothing and records no date.

### Validation and older backups

[`src/data/transfer.ts`](../src/data/transfer.ts) defines the backup writer and restore boundary.
[`src/data/schema.ts`](../src/data/schema.ts) defines normalization and migrations.
Import rejects a file larger than 5,000,000 bytes before reading it, and one with more than 20,000 logged days (or Flo cycles) before normalizing it.
Invalid JSON, a missing or malformed logged-days field (not a map, or a flow value that is not `null` or a known level), a newer numeric schema version or malformed diary data fails before replacement.
The current data stays unchanged when parsing fails or you cancel confirmation.

Not every malformed value rejects the whole file: normalization drops entries with an invalid date and defaults invalid settings.
Restore also removes future bleeding and diary dates. Review the restored result before deleting your original backup.
Unknown fields do not round-trip through this build.

Older backups can use `intensityByDay` instead of `days`, including the legacy `{ version, state }` envelope.
Unversioned data reads as schema 0. Before schema 2, an old `showFertility: true` default becomes unanswered;
`false` remains a deliberate choice. Missing newer fields use their current defaults.
Schema 3 added incomplete-cycle markers and local backup dates; schema 4 added independent diary entries.
Schema 5 adds device-local introduction and Calendar guidance flags; existing installations skip both hints.
Newer local-storage data opens read-only rather than being overwritten, and Export there saves the stored data as it is, as `tide-raw-YYYY-MM-DD.json`. A raw crash-recovery download preserves the stored blob without normalization.

### Upgrading an existing installation

Tide copies your existing data into separate browser storage on the first visit after this update.
An older tab can no longer overwrite the updated app's diary entries. Reload older tabs before logging more days;
changes made in them after the copy do not reach the updated app.
The old copy and its recovery backup remain on this device until **Delete all data** clears both generations.
If the copy fails, the recovery screen offers the original data as a download.
The JSON backup format stays at schema 5.

## Other imports and calendar files

A Tide JSON restore replaces bleeding history, diary entries, incomplete markers and portable settings.
Supported Clue, Flo, drip and Mensinator exports instead merge bleeding days only: existing Tide values win on overlapping dates.
They do not import diary entries or replace preferences. The confirmation shows the detected source and day count.
Tide reads Clue's `measurements.json` (from its export zip) or an older `.cluedata` backup, Flo's export, drip's CSV export and Mensinator's JSON export.
drip's excluded bleeding (bleeding it leaves out of its cycles) comes in as spotting.
Mensinator logs flow as a symptom: a period day with its Heavy, Medium or Light flow symptom comes in at that level, and one without, or with a renamed flow symptom, comes in with no level.
[`src/data/otherApps.ts`](../src/data/otherApps.ts) has the parsers.

An ICS file shares calendar events; it is not a backup and cannot restore your Tide history.
Its private flag neither encrypts events nor guarantees that a calendar service hides them.
