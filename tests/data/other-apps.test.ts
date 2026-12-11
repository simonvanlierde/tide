import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseOtherAppExport } from "../../src/data/otherApps";
import { isIsoDate } from "../../src/data/schema";
import { mergeImportedDays } from "../../src/data/transfer";
import { createAppState } from "../support/app";
import fixture from "./fixtures/drip-export.csv?raw";
import mensinatorFixture from "./fixtures/mensinator-export.json?raw";

const TODAY = "2026-04-10";
const parse = (data: unknown) => parseOtherAppExport(JSON.stringify(data), TODAY);

describe("parseOtherAppExport: Clue measurements.json", () => {
  it("maps Clue flow onto Tide's levels and ignores other measurement types", () => {
    expect(
      parse([
        { date: "2026-03-01", type: "period", value: { option: "light" } },
        { date: "2026-03-02", type: "period", value: { option: "medium" } },
        { date: "2026-03-03", type: "period", value: { option: "heavy" } },
        { date: "2026-03-04", type: "period", value: { option: "very_heavy" } },
        { date: "2026-03-05", type: "period", value: { option: "gushing" } },
        { date: "2026-03-06", type: "spotting", value: { option: "spotting" } },
        { date: "2026-03-07", type: "pain", value: { option: "cramps" } },
        { date: "2026-03-08", type: "feelings", value: { option: "happy" } },
      ]),
    ).toEqual({
      source: "Clue",
      days: {
        "2026-03-01": "light",
        "2026-03-02": "medium",
        "2026-03-03": "heavy",
        "2026-03-04": "heavy",
        // An unknown flow word still marks a bleeding day, with no level.
        "2026-03-05": null,
        "2026-03-06": "spotting",
      },
      skipped: [
        { kind: "feelings", rows: 1 },
        { kind: "pain", rows: 1 },
      ],
      ambiguous: 0,
    });
  });

  it("keeps the heaviest entry for a duplicated date and skips bad entries", () => {
    expect(
      parse([
        { date: "2026-03-01", type: "spotting" },
        { date: "2026-03-01", type: "period", value: { option: "light" } },
        { date: "2026-03-01", type: "period", value: { option: "medium" } },
        { date: "2026-03-02", type: "period", value: { option: "heavy" } },
        { date: "2026-03-02", type: "spotting" },
        { date: "2026-02-30", type: "period", value: { option: "heavy" } },
        { date: "yesterday", type: "period", value: { option: "heavy" } },
        { date: 20260303, type: "period" },
        { type: "period", value: { option: "heavy" } },
        null,
        "noise",
      ]),
    ).toEqual({
      source: "Clue",
      days: { "2026-03-01": "medium", "2026-03-02": "heavy" },
      skipped: [],
      // Bleeding records with an impossible, unreadable or missing date.
      ambiguous: 4,
    });
  });

  // The shape real exports carry: an id per record, dates not in order, and
  // multi-select types holding a list of options. Values here are invented.
  it("reads a record list in the shape of a real export", () => {
    expect(
      parse([
        {
          type: "period",
          id: "4f0c1d2e-0000-4000-8000-000000000001",
          date: "2026-02-03",
          value: { option: "medium" },
        },
        {
          type: "period",
          id: "4f0c1d2e-0000-4000-8000-000000000002",
          date: "2026-02-01",
          value: { option: "light" },
        },
        {
          type: "tests",
          id: "4f0c1d2e-0000-4000-8000-000000000003",
          date: "2026-02-15",
          value: [{ option: "ovulation_positive" }],
        },
      ]),
    ).toEqual({
      source: "Clue",
      days: { "2026-02-01": "light", "2026-02-03": "medium" },
      skipped: [{ kind: "tests", rows: 1 }],
      ambiguous: 0,
    });
  });

  it("does not read a period option of none as a bleeding day", () => {
    expect(
      parse([
        { date: "2026-03-01", type: "period", value: { option: "none" } },
        { date: "2026-03-02", type: "period", value: { option: "light" } },
        { date: "2026-03-02", type: "period", value: { option: "none" } },
      ]),
    ).toEqual({ source: "Clue", days: { "2026-03-02": "light" }, skipped: [], ambiguous: 0 });
    expect(parse({ data: [{ day: "2026-03-01", period: "none" }] })).toBeNull();
  });

  it("imports a spotting-only history", () => {
    expect(parse([{ date: "2026-03-06", type: "spotting" }])).toEqual({
      source: "Clue",
      days: { "2026-03-06": "spotting" },
      skipped: [],
      ambiguous: 0,
    });
  });

  it("drops days after today, and returns null when only those are left", () => {
    expect(
      parse([
        { date: "2026-04-10", type: "period", value: { option: "light" } },
        { date: "2026-04-11", type: "period", value: { option: "light" } },
      ]),
    ).toEqual({ source: "Clue", days: { "2026-04-10": "light" }, skipped: [], ambiguous: 1 });
    expect(parse({ data: [{ day: "2026-05-01", period: "heavy" }] })).toBeNull();
  });
});

describe("parseOtherAppExport: legacy .cluedata", () => {
  it("reads the period field of each day and ignores the rest", () => {
    expect(
      parse({
        data: [
          { day: "2026-03-01", period: "heavy", pain: ["cramps"] },
          { day: "2026-03-02", period: "very_heavy" },
          { day: "2026-03-03", period: "spotting" },
          { day: "2026-03-04", mood: "happy" },
          { day: "2026-13-01", period: "light" },
          { day: "2026-03-05T08:00:00Z", period: "light" },
          { period: "light" },
          // Empty fields and a zero reading hold nothing to leave out.
          { day: "2026-03-06", period: "light", pain: [], mood: "", bbt: 0, notes: {}, tags: null },
        ],
      }),
    ).toEqual({
      source: "Clue",
      days: {
        "2026-03-01": "heavy",
        "2026-03-02": "heavy",
        "2026-03-03": "spotting",
        "2026-03-05": "light",
        "2026-03-06": "light",
      },
      skipped: [
        { kind: "mood", rows: 1 },
        { kind: "pain", rows: 1 },
      ],
      ambiguous: 2,
    });
  });
});

describe("parseOtherAppExport: Flo", () => {
  const flo = (cycles: unknown[]) => parse({ operationalData: { cycles } });

  it("fills each cycle from start to end as plain logged days", () => {
    expect(
      flo([
        {
          period_start_date: "2026-03-01T00:00:00.000Z",
          period_end_date: "2026-03-03 23:59:59",
          other: 1,
        },
      ]),
    ).toEqual({
      source: "Flo",
      days: { "2026-03-01": null, "2026-03-02": null, "2026-03-03": null },
      skipped: [],
      ambiguous: 0,
    });
  });

  it("reads each day's flow from period_intensity", () => {
    expect(
      flo([
        {
          period_start_date: "2026-03-01 22:00:00.0",
          period_end_date: "2026-03-04 22:00:00.0",
          period_intensity: '{"0": 3, "1": 1, "2": 2, "9": 3}',
        },
        {
          period_start_date: "2026-04-01 00:00:00.0",
          period_end_date: null,
          period_intensity: "not json",
        },
      ])?.days,
    ).toEqual({
      "2026-03-01": "heavy",
      "2026-03-02": "light",
      "2026-03-03": "medium",
      "2026-03-04": null,
      "2026-04-01": null,
    });
  });

  it("treats a missing, invalid or earlier end as a one-day period", () => {
    expect(
      flo([
        { period_start_date: "2026-01-01" },
        { period_start_date: "2026-02-01", period_end_date: "soon" },
        { period_start_date: "2026-03-05", period_end_date: "2026-03-01" },
      ])?.days,
    ).toEqual({ "2026-01-01": null, "2026-02-01": null, "2026-03-05": null });
  });

  it("clamps a runaway span to 15 days and an end to today", () => {
    const result = flo([
      { period_start_date: "2026-01-01", period_end_date: "2026-03-01" },
      { period_start_date: "2026-04-08", period_end_date: "2026-04-20" },
      { period_start_date: "2026-05-01", period_end_date: "2026-05-03" },
    ]);
    // The capped span and the future start; an ongoing period's future end is no doubt.
    expect(result?.ambiguous).toBe(2);
    expect(Object.keys(result?.days ?? {}).sort()).toEqual([
      ...Array.from({ length: 15 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`),
      "2026-04-08",
      "2026-04-09",
      "2026-04-10",
    ]);
    // An ongoing period whose end lies more than 15 days ahead is read up to today, not shortened.
    const ongoing = parseOtherAppExport(
      JSON.stringify({
        operationalData: { cycles: [{ period_start_date: "2026-12-08", period_end_date: "2027-01-30" }] },
      }),
      "2026-12-11",
    );
    expect(Object.keys(ongoing?.days ?? {})).toHaveLength(4);
    expect(ongoing?.ambiguous).toBe(0);
  });

  it("skips a cycle that starts after today, even in the year 9999", () => {
    // Its day loop used to step past 9999-12-31, which has no IsoDate.
    expect(flo([{ period_start_date: "9999-12-31", period_end_date: "1970-01-01" }])).toBeNull();
  });

  it("keeps the heavier flow where cycles overlap", () => {
    expect(
      flo([
        { period_start_date: "2026-03-01", period_end_date: "2026-03-03", period_intensity: '{"0":3,"1":3,"2":3}' },
        { period_start_date: "2026-03-02", period_end_date: "2026-03-03" },
      ])?.days,
    ).toEqual({ "2026-03-01": "heavy", "2026-03-02": "heavy", "2026-03-03": "heavy" });
  });

  it("counts Flo's other non-empty lists as skipped records", () => {
    expect(
      parse({
        operationalData: {
          cycles: [{ period_start_date: "2026-03-01" }],
          point_events_manual_v2: [{}, {}, {}],
          notes: [{}],
          symptoms: [],
          settings: { theme: "dark" },
        },
      })?.skipped,
    ).toEqual([
      { kind: "point_events_manual_v2", rows: 3 },
      { kind: "notes", rows: 1 },
    ]);
  });

  it("merges overlapping cycles and skips invalid starts", () => {
    expect(
      flo([
        { period_start_date: "2026-03-01", period_end_date: "2026-03-02" },
        { period_start_date: "2026-03-02", period_end_date: "2026-03-03" },
        { period_start_date: "not a date" },
        { period_end_date: "2026-03-09" },
        null,
      ])?.days,
    ).toEqual({ "2026-03-01": null, "2026-03-02": null, "2026-03-03": null });
  });
});

describe("parseOtherAppExport: drip CSV", () => {
  // Invented days written the way drip's exporter writes them (see drip-export.csv).
  const csv = (...lines: string[]) => parseOtherAppExport(lines.join("\n"), TODAY);

  it("reads bleeding.value as Tide's levels, excluded bleeding as spotting, and counts the rest", () => {
    expect(parseOtherAppExport(fixture, TODAY)).toEqual({
      source: "drip",
      days: {
        "2026-03-01": "spotting",
        "2026-03-02": "light",
        "2026-03-03": "medium",
        "2026-03-04": "heavy",
        "2026-03-05": "spotting",
      },
      // Contraception columns are not read: 2026-03-02 holds only sex.pill, so sex counts once.
      skipped: [
        { kind: "note", rows: 2 },
        { kind: "temperature", rows: 2 },
        { kind: "cervix", rows: 1 },
        { kind: "desire", rows: 1 },
        { kind: "mood", rows: 1 },
        { kind: "mucus", rows: 1 },
        { kind: "pain", rows: 1 },
        { kind: "sex", rows: 1 },
      ],
      // A future day and an impossible one.
      ambiguous: 2,
    });
  });

  it.each([
    ["a quoted comma", '"a, b"'],
    ["doubled quotes", '"say ""hi"""'],
    ["a newline", '"one\ntwo"'],
    ["CRLF line ends", '"one\r\ntwo"'],
  ])("keeps the columns in line past a note with %s", (_, note) => {
    expect(
      parseOtherAppExport(
        `date,note.value,bleeding.value,bleeding.exclude\r\n2026-03-01,${note},3,false\r\n2026-03-02,,1,false\r\n`,
        TODAY,
      ),
    ).toMatchObject({ days: { "2026-03-01": "heavy", "2026-03-02": "light" }, skipped: [{ kind: "note", rows: 1 }] });
  });

  it("finds the columns by name, in any order, and marks an unknown level as a plain log", () => {
    expect(csv("bleeding.value,date", "7,2026-03-01", ",2026-03-02", "0,2026-03-03")).toEqual({
      source: "drip",
      days: { "2026-03-01": null, "2026-03-03": "spotting" },
      skipped: [],
      ambiguous: 0,
    });
  });

  it("keeps a bare carriage return inside a cell, as drip writes it unquoted", () => {
    expect(
      csv("date,temperature.note,bleeding.value", "2026-03-01,woke early\rslept again,2", "2026-03-02,,1\r"),
    ).toMatchObject({ days: { "2026-03-01": "medium", "2026-03-02": "light" }, ambiguous: 0 });
  });

  it("reads true and false in any case, as a spreadsheet re-save writes TRUE", () => {
    expect(csv("date,bleeding.value,bleeding.exclude", "2026-03-01,3,TRUE", "2026-03-02,2,False")).toMatchObject({
      days: { "2026-03-01": "spotting", "2026-03-02": "medium" },
    });
  });

  it("counts a row with more or fewer cells than the header as unclear, and reads none of it", () => {
    expect(csv("date,note.value,bleeding.value", "2026-03-01,a,b,2", "2026-03-02,1", "", "2026-03-03,,3")).toEqual({
      source: "drip",
      days: { "2026-03-03": "heavy" },
      skipped: [],
      ambiguous: 2,
    });
  });

  it.each([
    ["a quote left open at the end", ["date,bleeding.value", '2026-03-02,"unterminated', "2026-03-03,3"]],
    ["a header only", ["date,bleeding.value"]],
    ["no bleeding days", ["date,bleeding.value,note.value", "2026-03-01,,hi"]],
    ["a CSV without bleeding.value", ["date,flow", "2026-03-01,3"]],
    ["a CSV without date", ["day,bleeding.value", "2026-03-01,3"]],
  ])("returns null for %s", (_, lines) => {
    expect(csv(...lines)).toBeNull();
  });
});

describe("parseOtherAppExport: Mensinator", () => {
  // Invented rows in the shape of Mensinator's JSON export (see mensinator-export.json).
  // Its exporter writes one object per database table, every value a string.
  const backup = (periods: unknown, rest: Record<string, unknown> = {}) =>
    parse({ periods, symptoms: [], symptom_date: [], ovulations: [], app_settings: [], ...rest });

  it("reads period dates as bleeding days, with the level of a default flow symptom, and counts the rest", () => {
    expect(parseOtherAppExport(mensinatorFixture, TODAY)).toEqual({
      source: "Mensinator",
      days: {
        "2026-03-01": "medium",
        "2026-03-02": "heavy",
        "2026-03-03": null,
        "2026-03-29": null,
        "2026-03-30": null,
      },
      // The flow symptoms read are not counted: what is left is "Sore knees" and its one date.
      skipped: [
        { kind: "app_settings", rows: 2 },
        { kind: "ovulations", rows: 1 },
        { kind: "symptom_date", rows: 1 },
        { kind: "symptoms", rows: 1 },
      ],
      // The period row with no date.
      ambiguous: 1,
    });
  });

  it("matches flow symptoms by their default name, keeps the heavier of two, and reads them on period days only", () => {
    const flow = (symptom_date: string, symptom_id: string) => ({ symptom_date, symptom_id });
    expect(
      backup([{ date: "2026-03-01" }, { date: "2026-03-02" }, { date: "2026-03-03" }], {
        symptoms: [
          // A renamed default keeps its id, but no longer says which level it is.
          { id: "1", symptom_name: "Heavy days" },
          { id: "2", symptom_name: "Medium_Flow" },
          { id: "3", symptom_name: "Light_Flow" },
          { id: "4", symptom_name: "constructor" },
        ],
        symptom_date: [
          flow("2026-03-01", "1"),
          flow("2026-03-02", "3"),
          flow("2026-03-02", "2"),
          flow("2026-03-03", "4"),
          flow("2026-03-20", "3"),
        ],
      }),
    ).toEqual({
      source: "Mensinator",
      days: { "2026-03-01": null, "2026-03-02": "medium", "2026-03-03": null },
      // A flow symptom on a day outside a period is left out with the other symptoms.
      skipped: [
        { kind: "symptom_date", rows: 3 },
        { kind: "symptoms", rows: 2 },
      ],
      ambiguous: 0,
    });
  });

  it("counts rows of the wrong type or with an impossible or future date as unclear", () => {
    expect(
      backup([
        { date: "2026-03-01" },
        { date: 20260302 },
        { date: null },
        { date: "2026-02-30" },
        { date: "2026-04-11" },
        "2026-03-03",
        null,
        [],
      ]),
    ).toEqual({ source: "Mensinator", days: { "2026-03-01": null }, skipped: [], ambiguous: 7 });
  });

  it.each([
    ["a file cut off part way", mensinatorFixture.slice(0, mensinatorFixture.indexOf("2026-03-29"))],
    ["only future dates", JSON.stringify({ periods: [{ date: "2026-05-01" }], symptom_date: [] })],
    ["no periods", JSON.stringify({ periods: [], symptom_date: [{ symptom_date: "2026-03-01" }] })],
    // The export has no version field: another version's shape is told apart by its keys.
    ["periods that are not a list", JSON.stringify({ periods: { "2026-03-01": "1" }, symptom_date: [] })],
    ["periods rows keyed differently", JSON.stringify({ periods: [{ period_date: "2026-03-01" }], symptom_date: [] })],
    ["periods without symptom_date", JSON.stringify({ periods: [{ date: "2026-03-01" }] })],
  ])("returns null for %s", (_, text) => {
    expect(parseOtherAppExport(text, TODAY)).toBeNull();
  });
});

describe("parseOtherAppExport: unrecognised input", () => {
  it.each([
    ["not JSON", "{"],
    ["a scalar", "42"],
    ["null", "null"],
    ["some other object", JSON.stringify({ hello: "world" })],
    ["an empty Clue export", "[]"],
    ["a Clue export with no bleeding", JSON.stringify([{ date: "2026-03-01", type: "pain" }])],
    ["a Flo export with no cycles", JSON.stringify({ operationalData: { cycles: [] } })],
    ["Flo with cycles not an array", JSON.stringify({ operationalData: { cycles: {} } })],
  ])("returns null for %s", (_, text) => {
    expect(parseOtherAppExport(text, TODAY)).toBeNull();
  });
});

describe("mergeImportedDays", () => {
  it("fills empty days and leaves days already logged in Tide untouched", () => {
    const state = createAppState({
      intensityByDay: { "2026-03-01": "light", "2026-03-02": "spotting" },
      settings: { theme: "dark" },
    });
    const merged = mergeImportedDays(state, {
      "2026-03-01": "heavy",
      "2026-03-02": null,
      "2026-03-03": "medium",
    });
    expect(merged).toEqual({
      ...state,
      intensityByDay: {
        "2026-03-01": "light",
        "2026-03-02": "spotting",
        "2026-03-03": "medium",
      },
    });
  });
});

describe("parseOtherAppExport properties", () => {
  // Date-ish strings: real days and timestamps in any four-digit year,
  // impossible days, and junk.
  const anyDate = fc.date({
    min: new Date("0000-01-01T00:00:00Z"),
    max: new Date("9999-12-31T23:59:59Z"),
    noInvalidDate: true,
  });
  const dateish = fc.oneof(
    anyDate.map((date) => date.toISOString()),
    anyDate.map((date) => date.toISOString().slice(0, 10)),
    fc.stringMatching(/^\d{4}-\d{2}-\d{2}/),
    fc.string(),
  );
  const loose = fc.oneof(dateish, fc.anything());
  const clueMeasurements = fc.array(
    fc.record(
      {
        date: loose,
        type: fc.oneof(fc.constantFrom("period", "spotting", "pain"), loose),
        value: fc.oneof(fc.record({ option: fc.oneof(fc.string(), fc.anything()) }), fc.anything()),
      },
      { requiredKeys: [] },
    ),
  );
  const clueLegacy = fc.record({
    data: fc.array(fc.record({ day: loose, period: fc.oneof(fc.string(), fc.anything()) })),
  });
  const flo = fc.record({
    operationalData: fc.record({
      cycles: fc.array(
        fc.oneof(
          fc.record(
            {
              period_start_date: loose,
              period_end_date: loose,
              period_intensity: fc.oneof(
                fc.dictionary(fc.nat(20).map(String), fc.integer()).map((levels) => JSON.stringify(levels)),
                fc.string(),
                fc.anything(),
              ),
            },
            { requiredKeys: [] },
          ),
          fc.anything(),
        ),
      ),
    }),
  });
  // drip CSV: its two read columns with any cells, quotes and line breaks included.
  const drip = fc
    .array(fc.tuple(dateish, fc.oneof(fc.constantFrom("0", "1", "2", "3", ""), fc.string()), fc.string()))
    .map((rows) => ["date,bleeding.value,bleeding.exclude", ...rows.map((row) => row.join(","))].join("\n"));
  // Mensinator: periods rows of loose dates, and flow symptoms logged on loose dates.
  const symptomId = fc.oneof(fc.constantFrom("1", "2", "3"), fc.anything());
  const mensinator = fc.record({
    periods: fc.array(fc.oneof(fc.record({ date: loose }, { requiredKeys: [] }), fc.anything())),
    symptoms: fc.array(
      fc.record({
        id: symptomId,
        symptom_name: fc.oneof(fc.constantFrom("Heavy_Flow", "Light_Flow", "constructor"), fc.anything()),
      }),
    ),
    symptom_date: fc.array(fc.oneof(fc.record({ symptom_date: loose, symptom_id: symptomId }), fc.anything())),
  });
  const text = fc.oneof(
    fc.string(),
    drip,
    fc.jsonValue().map((value) => JSON.stringify(value)),
    fc.oneof(clueMeasurements, clueLegacy, flo, mensinator).map((value) => JSON.stringify(value)),
  );

  it("never throws, and returns only real days up to today", () => {
    fc.assert(
      fc.property(text, (input) => {
        const result = parseOtherAppExport(input, TODAY);
        for (const day of Object.keys(result?.days ?? {})) {
          expect(isIsoDate(day) && day <= TODAY).toBe(true);
        }
      }),
    );
  });
});
