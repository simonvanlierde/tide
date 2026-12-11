import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_VERSION } from "../../src/data/schema";
import { downloadRawState, exportAppState, keepDeviceSettings, parseImportedState } from "../../src/data/transfer";
import { MOODS, SYMPTOMS } from "../../src/domain/diary";
import { FLOW_INTENSITIES } from "../../src/domain/flow";
import type { AppState, LoggedFlow, ThemePreference } from "../../src/domain/types";
import type { LanguagePreference } from "../../src/i18n";
import { SUPPORTED_LANGUAGES } from "../../src/i18n";
import { formatIsoDate, getTodayIsoDate } from "../../src/utils/date";
import { createAppState } from "../support/app";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseImportedState", () => {
  it("imports the compact date -> flow backup format, deriving the period days from its keys", () => {
    const parsed = parseImportedState(
      JSON.stringify({
        days: { "2026-04-02": "heavy", "2026-04-03": "medium" },
        settings: { showFertility: false, theme: "dark" },
      }),
    );

    expect(parsed).toEqual(
      createAppState({
        periodDays: ["2026-04-02", "2026-04-03"],
        intensityByDay: { "2026-04-02": "heavy", "2026-04-03": "medium" },
        settings: { showFertility: false, theme: "dark" },
      }),
    );
  });

  it("keeps a backup's fertility answer, but asks again for an older backup's default", () => {
    const backup = (extra: object) =>
      JSON.stringify({
        days: { "2026-04-02": "medium" },
        settings: { showFertility: true },
        ...extra,
      });

    expect(parseImportedState(backup({})).settings.showFertility).toBeNull();
    expect(parseImportedState(backup({ schemaVersion: 2 })).settings.showFertility).toBe(true);
  });

  it("round-trips a state through export and back, dropping only transient dismiss state", () => {
    const state = createAppState({
      periodDays: ["2026-04-02", "2026-04-03"],
      intensityByDay: { "2026-04-02": "heavy" },
      settings: {
        dismissedOn: "2026-04-02",
        showFertility: false,
        language: "de",
        // Travels with the backup, so a new device updates the same events.
        calendarId: "3f2b8c1e-9a4d-4e7b-b6f0-2c5d8a1e7f93",
      },
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    exportAppState(state);
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;

    return blob.text().then((text) => {
      // dismissedOn is transient UI state and must not leave in the backup.
      expect(text).not.toContain("dismissedOn");
      expect(text).not.toContain("onboardingDismissed");
      expect(text).not.toContain("calendarHelpDismissed");
      expect(parseImportedState(text, "2026-04-15")).toEqual({
        ...state,
        intensityByDay: { "2026-04-02": "heavy", "2026-04-03": "medium" },
        settings: { ...state.settings, dismissedOn: null, lastBackupOn: null, backupReminderDismissedOn: null },
      });
      expect(click).toHaveBeenCalledOnce();
    });
  });

  it("throws on non-JSON so the caller can warn the user", () => {
    expect(() => parseImportedState("not json")).toThrow();
  });

  it("throws on JSON that is not a Tide backup instead of importing nothing", () => {
    for (const text of ["{}", "[]", "null", '{"cycles":[1,2]}']) {
      expect(() => parseImportedState(text)).toThrow();
    }
  });

  it("drops days after today", () => {
    const parsed = parseImportedState(
      JSON.stringify({ days: { "2099-01-01": null, "2026-04-02": "heavy" } }),
      "2026-05-01",
    );
    expect(parsed.intensityByDay).toEqual({ "2026-04-02": "heavy" });
    expect(parseImportedState(JSON.stringify({ days: { "2099-01-01": null } })).intensityByDay).toEqual({});
  });
  it("refuses a backup from a newer schema", () => {
    expect(() => parseImportedState(JSON.stringify({ schemaVersion: 99, days: { "2026-04-02": "heavy" } }))).toThrow();
  });
  it("still reads the legacy versioned envelope", () => {
    const parsed = parseImportedState(
      JSON.stringify({
        version: 1,
        state: { intensityByDay: { "2026-04-02": "light" } },
      }),
    );

    expect(parsed.intensityByDay).toEqual({ "2026-04-02": "light" });
  });

  it("drops malformed fields instead of corrupting state", () => {
    const parsed = parseImportedState(
      JSON.stringify({
        days: { nope: "heavy" },
        settings: "bad",
      }),
    );

    expect(parsed).toEqual(createAppState());
  });
});

describe("exportAppState", () => {
  it("downloads a formatted JSON backup and revokes its blob URL", async () => {
    const state = createAppState({ periodDays: ["2026-04-02"] });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    exportAppState(state);

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(await blob.text()).toBe(
      JSON.stringify(
        {
          schemaVersion: SCHEMA_VERSION,
          days: { "2026-04-02": "medium" },
          detailsByDay: {},
          incompleteCycleStarts: [],
          settings: {
            showFertility: null,
            showCycleDayNumbers: true,
            theme: "system",
            language: "system",
            calendarId: null,
          },
        },
        null,
        2,
      ),
    );
    expect(blob.type).toBe("application/json");
    expect(click).toHaveBeenCalledOnce();
    expect(click.mock.contexts[0]).toMatchObject({
      href: "blob:tide-backup",
      download: `tide-backup-${getTodayIsoDate()}.json`,
    });
    // Revocation is deferred a tick so the download has started first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:tide-backup");
  });
});

describe("backup round-trip property", () => {
  const TODAY = "2026-04-10";
  const day = fc
    .date({
      min: new Date("0001-01-01T00:00:00Z"),
      max: new Date(`${TODAY}T00:00:00Z`),
      noInvalidDate: true,
    })
    .map(formatIsoDate);
  const appState: fc.Arbitrary<AppState> = fc.record({
    detailsByDay: fc.dictionary(
      day,
      fc.record({
        symptoms: fc.option(fc.uniqueArray(fc.constantFrom(...SYMPTOMS), { minLength: 1 })),
        mood: fc.option(fc.constantFrom(...MOODS)),
        note: fc.string({ minLength: 1, maxLength: 1000 }),
      }),
    ),
    incompleteCycleStarts: fc.constant([]),
    intensityByDay: fc.dictionary(day, fc.constantFrom<LoggedFlow>(null, ...FLOW_INTENSITIES)),
    settings: fc.record({
      onboardingDismissed: fc.boolean(),
      calendarHelpDismissed: fc.boolean(),
      dismissedOn: fc.option(day),
      lastBackupOn: fc.option(day),
      backupReminderDismissedOn: fc.option(day),
      showFertility: fc.option(fc.boolean()),
      showCycleDayNumbers: fc.boolean(),
      theme: fc.constantFrom<ThemePreference>("system", "light", "dark"),
      language: fc.constantFrom<LanguagePreference>("system", ...SUPPORTED_LANGUAGES),
      calendarId: fc.option(fc.uuid({ version: 4 })),
    }),
  });

  it("imports an exported state back unchanged, except the transient dismiss day", async () => {
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    await fc.assert(
      fc.asyncProperty(appState, async (state) => {
        exportAppState(state);
        const blob = createObjectURL.mock.calls.at(-1)?.[0] as Blob;
        expect(parseImportedState(await blob.text(), TODAY)).toEqual({
          ...state,
          settings: {
            ...state.settings,
            dismissedOn: null,
            lastBackupOn: null,
            backupReminderDismissedOn: null,
            onboardingDismissed: true,
            calendarHelpDismissed: true,
          },
        });
      }),
    );
  });
});

describe("parseImportedState validation and calendar identity", () => {
  it.each([
    ["null", "null"],
    ["an array", '["2026-01-01"]'],
    ["a string", '"2026-01-01"'],
    ["a bad flow value", '{"2026-01-01":"HEAVY"}'],
    ["a number", "3"],
  ])("rejects days that are %s", (_name, days) => {
    expect(() => parseImportedState(`{"days":${days}}`, "2026-06-01")).toThrow();
  });

  it("rejects a bad intensityByDay map", () => {
    expect(() => parseImportedState('{"intensityByDay":null}', "2026-06-01")).toThrow();
  });

  it("keeps the calendar identity when the file has a future-dated day", () => {
    const text = JSON.stringify({
      days: { "2026-01-01": "medium", "2026-01-29": "medium", "2027-03-01": "medium" },
      settings: { calendarId: "7f0c6b0e-3f0e-4a2e-9a55-0d3a5f5d1a11" },
    });
    expect(parseImportedState(text, "2026-06-01").settings.calendarId).toBe("7f0c6b0e-3f0e-4a2e-9a55-0d3a5f5d1a11");
  });
});

describe("keepDeviceSettings", () => {
  it("keeps this device's calendar identity when the backup has none", () => {
    const current = createAppState({ settings: { calendarId: "device-id", lastBackupOn: "2026-05-01" } });
    const next = createAppState({ settings: { calendarId: null, lastBackupOn: null } });
    const result = keepDeviceSettings(current, next);
    expect(result.settings.calendarId).toBe("device-id");
    expect(result.settings.lastBackupOn).toBe("2026-05-01");
  });

  it("takes the backup's calendar identity when it has one", () => {
    const current = createAppState({ settings: { calendarId: "device-id" } });
    const next = createAppState({ settings: { calendarId: "file-id" } });
    expect(keepDeviceSettings(current, next).settings.calendarId).toBe("file-id");
  });
});

describe("readImportFile", () => {
  const TODAY = "2026-04-10";
  const json = (data: unknown) => new File([JSON.stringify(data)], "import.json", { type: "application/json" });
  // One-day entries from 1900 on, so every date is distinct and in the past.
  const pastDays = (n: number) =>
    Array.from({ length: n }, (_, i) => new Date(Date.UTC(1900, 0, 1 + i)).toISOString().slice(0, 10));
  const clue = () => json([{ date: "2026-03-01", type: "period", value: { option: "heavy" } }]);
  const sized = (size: number) => {
    const file = json({ days: { "2026-03-01": null } });
    Object.defineProperty(file, "size", { get: () => size });
    return file;
  };
  const unreadable = () => {
    const file = json({ days: {} });
    vi.spyOn(file, "text").mockRejectedValue(new Error("unreadable"));
    return file;
  };

  afterEach(() => {
    vi.doUnmock("../../src/data/otherApps");
    vi.resetModules();
  });

  it.each([
    ["a Tide backup", () => json({ days: { "2026-03-01": "heavy" } }), { kind: "backup" }],
    ["a Clue export", clue, { kind: "merge", source: "Clue" }],
    [
      "a Flo export",
      () => json({ operationalData: { cycles: [{ period_start_date: "2026-03-01" }] } }),
      { kind: "merge", source: "Flo" },
    ],
    [
      "a Mensinator export",
      () => json({ periods: [{ id: "1", date: "2026-03-01", period_id: "1" }], symptom_date: [] }),
      { kind: "merge", source: "Mensinator" },
    ],
    [
      "a drip CSV export",
      () => new File(["date,bleeding.value\n2026-03-01,2"], "drip-export.csv", { type: "text/csv" }),
      { kind: "merge", source: "drip" },
    ],
    [
      "a drip CSV export with too many days",
      () => new File([["date,bleeding.value", ...pastDays(20_001).map((day) => `${day},1`)].join("\n")], "drip.csv"),
      { kind: "error", reason: "tooBig" },
    ],
    ["an unknown JSON file", () => json({ hello: "world" }), { kind: "error", reason: "unknown" }],
    ["a file that is not JSON", () => new File(["not json"], "x.json"), { kind: "error", reason: "unknown" }],
    ["a file at the size cap", () => sized(5_000_000), { kind: "backup" }],
    ["a file over 5 MB", () => sized(5_000_001), { kind: "error", reason: "tooBig" }],
    [
      "a backup with too many days",
      () => json({ days: Object.fromEntries(pastDays(20_001).map((day) => [day, null])) }),
      { kind: "error", reason: "tooBig" },
    ],
    [
      "a Flo export with too many cycles for the day cap",
      () => json({ operationalData: { cycles: pastDays(1_334).map((day) => ({ period_start_date: day })) } }),
      { kind: "error", reason: "tooBig" },
    ],
    ["an unreadable file", unreadable, { kind: "error", reason: "unreadable" }],
    ["another app's file when its reader cannot load", clue, { kind: "error", reason: "unavailable" }],
  ])("reads %s", async (name, file, expected) => {
    if (name.includes("cannot load")) {
      vi.doMock("../../src/data/otherApps", () => {
        throw new Error("chunk failed to load");
      });
    }
    const { readImportFile } = await import("../../src/data/transfer");
    expect(await readImportFile(file(), TODAY)).toMatchObject(expected);
  });
});

describe("saving a file on a phone", () => {
  // A touch-first browser that can share files, whose share sheet ends as `share` says.
  function stubPhone(share: () => Promise<void>, coarse = true) {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: coarse && query === "(pointer: coarse)" }));
    const spy = vi.fn((_data: ShareData) => share());
    Object.assign(navigator, { canShare: () => true, share: spy });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:tide-backup");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    return { share: spy, click };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "canShare");
    Reflect.deleteProperty(navigator, "share");
  });

  it("hands the backup to the share sheet instead of downloading it", async () => {
    const { share, click } = stubPhone(async () => {});
    expect(await exportAppState(createAppState({ periodDays: ["2026-04-02"] }))).toBe("shared");
    const file = share.mock.calls[0]?.[0].files?.[0] as File;
    expect(file.name).toBe(`tide-backup-${getTodayIsoDate()}.json`);
    expect(file.type).toBe("application/json");
    expect(JSON.parse(await file.text()).days).toEqual({ "2026-04-02": "medium" });
    expect(click).not.toHaveBeenCalled();
  });

  it("saves nothing when the share sheet is closed", async () => {
    const { click } = stubPhone(() => Promise.reject(new DOMException("closed", "AbortError")));
    expect(await exportAppState(createAppState())).toBe("cancelled");
    expect(click).not.toHaveBeenCalled();
  });

  it("downloads the file when sharing fails for another reason", async () => {
    const { click } = stubPhone(() => Promise.reject(new DOMException("no gesture", "NotAllowedError")));
    expect(await exportAppState(createAppState())).toBe("downloaded");
    expect(click).toHaveBeenCalledOnce();
  });

  it("downloads on a mouse-first device even when it could share", async () => {
    const { share, click } = stubPhone(async () => {}, false);
    expect(await exportAppState(createAppState())).toBe("downloaded");
    expect(share).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledOnce();
  });

  it("keeps the crash screen's raw export a plain download", () => {
    const { share, click } = stubPhone(async () => {});
    downloadRawState("{}");
    expect(share).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledOnce();
  });
});
