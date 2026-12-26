// biome-ignore lint/correctness/noNodejsModules: this check runs in Node, outside the browser.
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultAppState,
  ISO_DATE_RE,
  LANGUAGE_PREFERENCES,
  LEGACY_STORAGE_KEY,
  SCHEMA_VERSION,
  THEME_PREFERENCES,
  UUID_RE,
} from "../../src/data/schema";
import { loadStoredState, saveAppState } from "../../src/data/storage";
import { exportAppState, MAX_IMPORT_DAYS, parseImportedState } from "../../src/data/transfer";
import { MAX_NOTE_LENGTH, MOODS, SYMPTOMS } from "../../src/domain/diary";
import { FLOW_INTENSITIES } from "../../src/domain/flow";
import type { AppState } from "../../src/domain/types";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));

// The text of the file the exporter hands to the browser as a download.
async function exportedText(state: AppState): Promise<string> {
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:backup-example");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  await exportAppState(state);
  const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
  return blob.text();
}

it("exports and restores the documented schema 5 example without losing persistent data", async () => {
  const example = readJson("docs/backup-example.json");
  const state = {
    intensityByDay: example.days,
    detailsByDay: example.detailsByDay,
    incompleteCycleStarts: example.incompleteCycleStarts,
    settings: { ...defaultAppState.settings, ...example.settings },
  };
  const text = await exportedText(state);
  expect(JSON.parse(text)).toEqual(example);
  const restored = parseImportedState(text, "2026-03-01");
  const restoredState = {
    ...state,
    settings: { ...state.settings, onboardingDismissed: true, calendarHelpDismissed: true },
  };
  expect(restored).toEqual(restoredState);
  expect(saveAppState(restored)).toBe(true);
  expect(loadStoredState()).toEqual({ state: restoredState, readOnly: false });
});

const schema = readJson(`docs/backup-v${SCHEMA_VERSION}.schema.json`);

describe("published JSON Schema", () => {
  // Checks the date's shape only; whether the date exists is the parser's check.
  const validate = new Ajv2020({ formats: { date: true } }).compile(schema);
  const errors = (data: unknown) => (validate(data) ? [] : validate.errors);
  const example = readJson("docs/backup-example.json");

  it.each(["docs/backup-example.json", "tests/fixtures/backup-v5.json"])("accepts %s", (file) => {
    expect(errors(readJson(file))).toEqual([]);
  });

  it("accepts an exported backup with every nullable value null", async () => {
    const text = await exportedText({
      ...defaultAppState,
      intensityByDay: { "2026-01-02": null },
      detailsByDay: { "2026-01-02": { symptoms: null, mood: null, note: "" } },
    });
    const backup = JSON.parse(text);
    expect(backup.settings).toMatchObject({ showFertility: null, calendarId: null });
    expect(errors(backup)).toEqual([]);
  });

  it("accepts settings a later build may add", () => {
    const settings = { ...example.settings, theme: "sepia", language: "it", weekStart: "monday" };
    expect(errors({ ...example, settings })).toEqual([]);
  });

  it.each([
    ["an older backup", readJson("tests/fixtures/backup-v4.json"), "/schemaVersion", "const"],
    ["an unknown flow level", { ...example, days: { "2026-01-02": "flood" } }, "/days/2026-01-02", "enum"],
    ["days as a list", { ...example, days: ["2026-01-02"] }, "/days", "type"],
    ["missing days", { ...example, days: undefined }, "", "required"],
    ["a missing version", { ...example, schemaVersion: undefined }, "", "required"],
    [
      "a diary entry without a note",
      { ...example, detailsByDay: { "2026-01-02": { symptoms: null, mood: null } } },
      "/detailsByDay/2026-01-02",
      "required",
    ],
  ])("rejects %s", (_name, data, instancePath, keyword) => {
    expect(errors(data)).toEqual([expect.objectContaining({ instancePath, keyword })]);
  });

  it("holds the values and limits the parser uses", () => {
    const { properties: top, $defs } = schema;
    const details = top.detailsByDay.additionalProperties.properties;
    const settings = top.settings.properties;

    expect(schema.$id.endsWith(`/docs/backup-v${SCHEMA_VERSION}.schema.json`)).toBe(true);
    expect(top.schemaVersion.const).toBe(SCHEMA_VERSION);
    expect($defs.date.pattern).toBe(ISO_DATE_RE.source);
    expect(top.days.additionalProperties.enum).toEqual([null, ...FLOW_INTENSITIES]);
    expect(top.days.maxProperties).toBe(MAX_IMPORT_DAYS);
    expect(details.symptoms.items.enum).toEqual(SYMPTOMS);
    expect(details.mood.enum).toEqual([null, ...MOODS]);
    expect(details.note.maxLength).toBe(MAX_NOTE_LENGTH);
    // Settings are open to new keys, so validation cannot notice one the schema does not list.
    expect(Object.keys(settings).sort()).toEqual(Object.keys(example.settings).sort());
    expect(settings.theme.examples).toEqual(THEME_PREFERENCES);
    expect(settings.language.examples).toEqual(LANGUAGE_PREFERENCES);
    expect(settings.calendarId.anyOf[1].pattern).toBe(UUID_RE.source);
  });
});

// Each file is one history exported (backup-*) and saved (stored-*) by the build that introduced its
// schema version: v0 0919883 (last unversioned), v1 b198759, v2 252fadd, v3 429182c, v4 7571ccc,
// v5 ed219d4. Never regenerate them: they stand for files users already hold.
// A field renamed in normalizeAppState and in a hand-built literal would still pass; these files cannot follow along.
const fixtures = [
  ...[0, 1, 2, 3, 4, 5].flatMap((version) => [
    { file: `backup-v${version}.json`, version, stored: false },
    { file: `stored-v${version}.json`, version, stored: true },
  ]),
  // Pre-release builds wrapped the unversioned state; no commit wrote one, so it wraps stored-v0.
  { file: "stored-envelope.json", version: 0, stored: true },
];

// Every file holds the same history; a version or file kind only decides which fields it carries.
function expectedState(version: number, stored: boolean): AppState {
  return {
    intensityByDay: {
      "2026-01-02": null,
      "2026-01-03": "heavy",
      "2026-01-04": "medium",
      "2026-01-05": "light",
      "2026-01-30": "medium",
      "2026-01-31": "light",
      "2026-02-01": "spotting",
      "2026-02-27": "heavy",
      "2026-02-28": "light",
    },
    detailsByDay:
      version >= 4
        ? {
            "2026-01-03": { symptoms: ["cramps", "fatigue"], mood: "low", note: "Tea and a hot water bottle." },
            // Version 4 had an explicit "No symptoms" ([]); it now loads as none logged.
            "2026-01-14": { symptoms: null, mood: "good", note: "" },
            "2026-02-27": { symptoms: null, mood: null, note: "Swam twenty lengths." },
          }
        : {},
    incompleteCycleStarts: version >= 3 ? ["2026-01-02"] : [],
    settings: {
      // Logging a day dismisses onboarding, so no build saved false beside a history.
      onboardingDismissed: true,
      calendarHelpDismissed: !(stored && version >= 5),
      dismissedOn: stored ? "2026-02-28" : null,
      lastBackupOn: stored && version >= 3 ? "2026-02-20" : null,
      backupReminderDismissedOn: stored && version >= 3 ? "2026-02-21" : null,
      // Before version 2 nobody was asked; the old default true means "not asked".
      showFertility: version >= 2 ? true : null,
      showCycleDayNumbers: false,
      theme: "dark",
      language: "nl",
      calendarId: version >= 3 ? "5b1e9d2a-7c43-4f08-a6e1-2d9c80f4b317" : null,
    },
  };
}

describe.each(fixtures)("$file", ({ file, version, stored }) => {
  const text = readFileSync(`tests/fixtures/${file}`, "utf8");

  it("imports as a backup with every day, detail and setting kept", () => {
    expect(parseImportedState(text, "2026-03-01")).toEqual(expectedState(version, stored));
  });

  it("loads from storage written by that build with every day, detail and setting kept", () => {
    localStorage.setItem(LEGACY_STORAGE_KEY, text);
    expect(loadStoredState()).toEqual({ state: expectedState(version, stored), readOnly: false });
  });
});
