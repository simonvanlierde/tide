import type { ExpectedCycle } from "../domain/cycle";
import type { IsoDate } from "../domain/types";
import { addDays } from "../utils/date";
import { saveFile } from "./transfer";

// UIDs carry the cycle number and the device's calendar id, so importing a
// newer file moves an event to its new date instead of adding a second one.
const UID_DOMAIN = "tide.duinlab.nl";

interface CalendarWords {
  period: string;
  /** Description on period events, given the most likely start. */
  estimate: (mostLikely: IsoDate) => string;
  fertile: string;
  /** Description on fertile-window events. */
  disclaimer: string;
}

interface CalendarOptions {
  today: IsoDate;
  fertility: boolean;
  /** Adds a reminder to each period event. */
  alarm: boolean;
  /** Days each side of the most likely start that a period event spans. */
  rangeDays: number;
  words: CalendarWords;
  now: Date;
  calendarId: string;
}

const icsDate = (day: IsoDate) => day.replaceAll("-", "");

// RFC 5545 3.3.11: backslash, semicolon, comma and newline are escaped in TEXT.
const escapeText = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\n/g, "\\n");

// RFC 5545 3.1: a line longer than 75 octets continues after CRLF and one
// space. Counted in UTF-8 bytes, and never splits a character.
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  let folded = "";
  let width = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (width + size > 75) {
      folded += "\r\n ";
      width = 1;
    }
    folded += char;
    width += size;
  }
  return folded;
}

// A TRIGGER counts from the all-day DTSTART at 00:00, so this fires at 09:00
// two days before: a bare -P2D would fire at midnight.
const alarm = (text: string) => [
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "TRIGGER:-P1DT15H",
  `DESCRIPTION:${escapeText(text)}`,
  "END:VALARM",
];

// An all-day event from `first` through `last`; DTEND is exclusive.
function event(
  uid: string,
  first: IsoDate,
  last: IsoDate,
  summary: string,
  stamp: string,
  sequence: number,
  description: string,
  alarms: string[] = [],
) {
  return [
    "BEGIN:VEVENT",
    `UID:${uid}@${UID_DOMAIN}`,
    `DTSTAMP:${stamp}`,
    `SEQUENCE:${sequence}`,
    `DTSTART;VALUE=DATE:${icsDate(first)}`,
    `DTEND;VALUE=DATE:${icsDate(addDays(last, 1))}`,
    `SUMMARY:${escapeText(summary)}`,
    `DESCRIPTION:${escapeText(description)}`,
    // Shared calendars show only "busy" or nothing, and an estimate
    // shouldn't mark the day as busy at all.
    "CLASS:PRIVATE",
    "TRANSP:TRANSPARENT",
    ...alarms,
    "END:VEVENT",
  ];
}

export function buildCalendar(
  cycles: ExpectedCycle[],
  { today, fertility, alarm: remind, rangeDays, words, now, calendarId }: CalendarOptions,
): string {
  const stamp = `${now.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
  // Seconds since 2025, so it rises between exports in the same minute and stays
  // above the minute count older files used (int32 lasts until about 2093).
  const sequence = Math.floor((now.getTime() - Date.UTC(2025, 0, 1)) / 1000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tide//Expected periods//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  for (const cycle of cycles) {
    lines.push(
      ...event(
        `period-${cycle.number}-${calendarId}`,
        addDays(cycle.periodStart, -rangeDays),
        addDays(cycle.periodStart, rangeDays),
        words.period,
        stamp,
        sequence,
        words.estimate(cycle.periodStart),
        remind ? alarm(words.period) : [],
      ),
    );
    // A window already over has nothing left to plan around.
    if (fertility && cycle.fertileTo >= today) {
      lines.push(
        ...event(
          `fertile-${cycle.number}-${calendarId}`,
          cycle.fertileFrom,
          cycle.fertileTo,
          words.fertile,
          stamp,
          sequence,
          words.disclaimer,
        ),
      );
    }
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

export function saveCalendar(cycles: ExpectedCycle[], options: CalendarOptions) {
  return saveFile(buildCalendar(cycles, options), `tide-expected-periods-${options.today}.ics`, "text/calendar");
}
