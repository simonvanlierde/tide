import { describe, expect, it } from "vitest";
import { buildCalendar, foldLine } from "../../src/data/calendarFile";
import type { ExpectedCycle } from "../../src/domain/cycle";

const CYCLES: ExpectedCycle[] = [
  {
    number: 4,
    periodStart: "2026-04-29",
    fertileFrom: "2026-04-10",
    fertileTo: "2026-04-16",
  },
  {
    number: 5,
    periodStart: "2026-05-27",
    fertileFrom: "2026-05-08",
    fertileTo: "2026-05-14",
  },
];

const WORDS = {
  period: "Expected period",
  estimate: (day: string) => `Estimate. Most likely ${day}.`,
  fertile: "Fertile window",
  disclaimer: "For information only; not birth control.",
};

const NOW = new Date("2026-04-20T09:30:15.123Z");
const CALENDAR_ID = "3f2b8c1e-9a4d-4e7b-b6f0-2c5d8a1e7f93";

function build(fertility: boolean, alarm = false) {
  return buildCalendar(CYCLES, {
    today: "2026-04-20",
    fertility,
    alarm,
    rangeDays: 2,
    words: WORDS,
    now: NOW,
    calendarId: CALENDAR_ID,
  });
}

const OPTIONS = {
  today: "2026-04-20",
  fertility: false,
  alarm: false,
  rangeDays: 0,
  words: WORDS,
  now: NOW,
  calendarId: CALENDAR_ID,
} as const;

const vevents = (ics: string) => ics.split("BEGIN:VEVENT").slice(1);

describe("buildCalendar", () => {
  it("writes one all-day event per expected period, spanning its range, CRLF throughout", () => {
    const ics = build(false);

    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(ics.split("\r\n").slice(0, 5)).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Tide//Expected periods//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
    ]);
    expect(ics).toContain(
      [
        "BEGIN:VEVENT",
        `UID:period-4-${CALENDAR_ID}@tide.duinlab.nl`,
        "DTSTAMP:20260420T093015Z",
        `SEQUENCE:${Math.floor((NOW.getTime() - Date.UTC(2025, 0, 1)) / 1000)}`,
        // 04-27 through 05-01: the most likely day ± 2, DTEND exclusive.
        "DTSTART;VALUE=DATE:20260427",
        "DTEND;VALUE=DATE:20260502",
        "SUMMARY:Expected period",
        "DESCRIPTION:Estimate. Most likely 2026-04-29.",
        "CLASS:PRIVATE",
        "TRANSP:TRANSPARENT",
        "END:VEVENT",
      ].join("\r\n"),
    );
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
    expect(ics).not.toContain("fertile");
    expect(ics).not.toContain("VALARM");
  });

  it("adds a reminder 2 days before, at 09:00, to period events only", () => {
    const events = vevents(build(true, true));
    const periods = events.filter((e) => e.includes("UID:period-"));
    const fertile = events.filter((e) => e.includes("UID:fertile-"));

    expect(periods).toHaveLength(2);
    expect(fertile).toHaveLength(1);
    for (const e of periods) {
      // TRIGGER counts from the all-day DTSTART at 00:00, so -P1DT15H is 09:00 two days before.
      expect(e).toContain(
        [
          "BEGIN:VALARM",
          "ACTION:DISPLAY",
          "TRIGGER:-P1DT15H",
          "DESCRIPTION:Expected period",
          "END:VALARM",
          "END:VEVENT",
        ].join("\r\n"),
      );
    }
    for (const e of fertile) {
      expect(e).not.toContain("VALARM");
    }
  });

  it("raises SEQUENCE between exports a second apart, above the old minute count", () => {
    const sequence = (now: Date) =>
      Number(
        buildCalendar(CYCLES, { ...OPTIONS, now })
          .match(/^SEQUENCE:(\d+)$/m)
          ?.at(1),
      );
    const later = new Date(NOW.getTime() + 1000);

    expect(sequence(later)).toBeGreaterThan(sequence(NOW));
    // Files already exported counted minutes; a newer file must still win.
    expect(sequence(NOW)).toBeGreaterThan(Math.floor(NOW.getTime() / 60_000));
  });

  it("keeps the same UIDs whatever the range or reminder", () => {
    const uids = (ics: string) => ics.match(/^UID:.*$/gm);
    const plain = buildCalendar(CYCLES, {
      today: "2026-04-20",
      fertility: true,
      alarm: false,
      rangeDays: 0,
      words: WORDS,
      now: NOW,
      calendarId: CALENDAR_ID,
    });

    expect(uids(build(true, true))).toEqual(uids(plain));
  });

  it("folds a long localised description within 75 octets", () => {
    const ics = buildCalendar(CYCLES.slice(0, 1), {
      today: "2026-04-20",
      fertility: false,
      alarm: true,
      rangeDays: 3,
      words: {
        ...WORDS,
        estimate: (day) =>
          `Estimation, pas une certitude. Le plus probable : le ${day} ; quelques jours plus tôt, c’est normal.`,
      },
      now: NOW,
      calendarId: CALENDAR_ID,
    });
    const bytes = (text: string) => new TextEncoder().encode(text).length;

    for (const line of ics.split("\r\n")) {
      expect(bytes(line)).toBeLessThanOrEqual(75);
    }
    expect(ics.replaceAll("\r\n ", "")).toContain(
      "DESCRIPTION:Estimation\\, pas une certitude. Le plus probable : le 2026-04-29 \\; quelques jours plus tôt\\, c’est normal.",
    );
  });

  it("adds fertile windows only when asked, skipping one that is over", () => {
    const ics = build(true);

    expect(ics).toContain(
      [
        `UID:fertile-5-${CALENDAR_ID}@tide.duinlab.nl`,
        "DTSTAMP:20260420T093015Z",
        `SEQUENCE:${Math.floor((NOW.getTime() - Date.UTC(2025, 0, 1)) / 1000)}`,
        "DTSTART;VALUE=DATE:20260508",
        "DTEND;VALUE=DATE:20260515",
        "SUMMARY:Fertile window",
        "DESCRIPTION:For information only\\; not birth control.",
      ].join("\r\n"),
    );
    // The first window ended on 04-16, before today.
    expect(ics).not.toContain("fertile-4-");
  });

  it("escapes commas and backslashes in text", () => {
    const ics = buildCalendar(CYCLES.slice(0, 1), {
      today: "2026-04-20",
      fertility: false,
      alarm: false,
      rangeDays: 0,
      words: { ...WORDS, period: "Période, prévue \\ estimée" },
      now: NOW,
      calendarId: CALENDAR_ID,
    });

    expect(ics).toContain("SUMMARY:Période\\, prévue \\\\ estimée");
  });
});

describe("foldLine", () => {
  it("leaves a line of 75 octets alone", () => {
    const line = "x".repeat(75);
    expect(foldLine(line)).toBe(line);
  });

  it("folds at 75 octets with CRLF and a space, never inside a character", () => {
    const line = `SUMMARY:${"é".repeat(60)}`;
    const folded = foldLine(line);
    const parts = folded.split("\r\n");
    const bytes = (text: string) => new TextEncoder().encode(text).length;

    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(bytes(part)).toBeLessThanOrEqual(75);
    }
    for (const part of parts.slice(1)) {
      expect(part.startsWith(" ")).toBe(true);
    }
    // Unfolding gives the original line back.
    expect(folded.replaceAll("\r\n ", "")).toBe(line);
  });
});
