import { describe, expect, it } from "vitest";
import { explainForecast, forecast, getExpectedCycles } from "../../src/domain/cycle";
import type { IsoDate } from "../../src/domain/types";
import { addDays } from "../../src/utils/date";
import { startsEndingOn } from "../support/cycles";

const TODAY = "2026-04-09";

describe("explainForecast", () => {
  it("shows the last six cycle lengths, their median, spread and range", () => {
    // Seven cycles: the oldest (40) falls outside the six-cycle window.
    const periodDays = startsEndingOn("2026-04-01", [40, 27, 30, 28, 29, 31, 26]);
    const f = forecast({ today: TODAY, periodDays, fertility: false });

    const explained = explainForecast(f);

    expect(explained).toMatchObject({
      cycleLengths: [27, 30, 28, 29, 31, 26],
      median: 28.5,
      cycleLength: 29,
      lastStart: "2026-04-01",
      nextPeriod: "2026-04-30",
      spreadDays: 1.7,
      // 6+ cycles: ± max(ceil(1.7), 3) = 3 days
      range: { from: "2026-04-27", to: "2026-05-03", days: 3, tableDays: 3 },
      fertility: null,
    });
  });

  it("explains the fertile window, widened by the spread, when fertility is on", () => {
    // Lengths 24 and 32: standard deviation 4, so the window widens by 4.
    const periodDays = startsEndingOn("2026-04-01", [24, 32]);
    const f = forecast({ today: TODAY, periodDays, fertility: true });

    expect(explainForecast(f)?.fertility).toEqual({
      ovulation: "2026-04-15",
      lutealDays: 14,
      from: "2026-04-06",
      to: "2026-04-20",
      daysBefore: 9,
      daysAfter: 5,
      widening: 4,
    });
  });

  it("names the 28-day default and gives the cold-start range before a full cycle", () => {
    const f = forecast({
      today: TODAY,
      periodDays: ["2026-04-01"],
      fertility: false,
    });

    expect(explainForecast(f)).toMatchObject({
      cycleLengths: [],
      median: null,
      cycleLength: 28,
      nextPeriod: "2026-04-29",
      spreadDays: null,
      range: { from: "2026-04-23", to: "2026-05-05", days: 6, tableDays: 6 },
    });
  });

  it("explains the actual ovulation offset for a short cycle", () => {
    const f = forecast({
      today: TODAY,
      periodDays: startsEndingOn("2026-04-01", [10]),
      fertility: true,
    });

    expect(explainForecast(f)).toMatchObject({
      nextPeriod: "2026-04-11",
      fertility: { ovulation: "2026-04-02", lutealDays: 9 },
    });
  });

  // One case per row of RANGE_HALF_WIDTH_DAYS; the point estimate stays the median's.
  it.each([
    { lengths: [], next: "2026-04-29", days: 6 },
    { lengths: [30], next: "2026-05-01", days: 5 },
    { lengths: [28, 28], next: "2026-04-29", days: 4 },
    { lengths: [29, 28, 27, 29, 28], next: "2026-04-29", days: 4 },
    { lengths: [28, 29, 28, 27, 28, 28], next: "2026-04-29", days: 3 },
  ])("gives ±$days days after $lengths.length full cycles", ({ lengths, next, days }) => {
    const f = forecast({ today: TODAY, periodDays: startsEndingOn("2026-04-01", lengths), fertility: false });

    expect(f.nextPeriod.date).toBe(next);
    expect(explainForecast(f)?.range).toEqual({
      from: addDays(next as IsoDate, -days),
      to: addDays(next as IsoDate, days),
      days,
      tableDays: days,
    });
  });

  it("widens to the shown spread, rounded up, when it beats the table", () => {
    // Standard deviation 8.014: shown as 8.0, the range is ±8, wider than the table's ±4.
    const periodDays = startsEndingOn("2026-04-01", [20, 20, 37]);
    const f = forecast({ today: TODAY, periodDays, fertility: false });

    expect(explainForecast(f)).toMatchObject({
      nextPeriod: "2026-04-21",
      spreadDays: 8,
      range: { from: "2026-04-13", to: "2026-04-29", days: 8, tableDays: 4 },
    });

    // A spread of 4.5 rounds up to ±5.
    const uneven = forecast({ today: TODAY, periodDays: startsEndingOn("2026-04-01", [24, 33]), fertility: false });
    expect(explainForecast(uneven)).toMatchObject({ spreadDays: 4.5, range: { days: 5, tableDays: 4 } });
  });

  it("has nothing to explain without a forecast", () => {
    expect(explainForecast(forecast({ today: TODAY, periodDays: [], fertility: true }))).toBeNull();
  });
});

describe("getExpectedCycles", () => {
  it("lists the next expected starts with stable cycle numbers", () => {
    const periodDays = startsEndingOn("2026-04-01", [28, 28]);
    const f = forecast({ today: TODAY, periodDays, fertility: false });

    expect(getExpectedCycles(f, TODAY, 3)).toEqual([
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
      {
        number: 6,
        periodStart: "2026-06-24",
        fertileFrom: "2026-06-05",
        fertileTo: "2026-06-11",
      },
    ]);
  });

  it("skips a start that is already overdue, keeping the numbers", () => {
    const periodDays = startsEndingOn("2026-03-01", [28]);
    // Next period 03-29 is 5 days late on 04-03.
    const f = forecast({ today: "2026-04-03", periodDays, fertility: false });

    const cycles = getExpectedCycles(f, "2026-04-03", 2);

    expect(cycles.map((c) => [c.number, c.periodStart])).toEqual([
      [4, "2026-04-26"],
      [5, "2026-05-24"],
    ]);
  });

  it("keeps the numbers of the cycles still ahead once a period is logged", () => {
    const periodDays = startsEndingOn("2026-04-01", [28, 28]);
    const before = getExpectedCycles(forecast({ today: TODAY, periodDays, fertility: false }), TODAY, 3);
    // The period expected on 04-29 comes two days late.
    const later = "2026-05-02";
    const after = getExpectedCycles(
      forecast({
        today: later,
        periodDays: [...periodDays, "2026-05-01", "2026-05-02"],
        fertility: false,
      }),
      later,
      2,
    );

    // The same cycles keep their numbers, so a newer file moves them.
    expect(after.map((c) => c.number)).toEqual(before.slice(1).map((c) => c.number));
    expect(after.map((c) => c.periodStart)).toEqual(["2026-05-29", "2026-06-26"]);
    expect(before.slice(1).map((c) => c.periodStart)).toEqual(["2026-05-27", "2026-06-24"]);
  });

  it("is empty without a forecast", () => {
    const f = forecast({ today: TODAY, periodDays: [], fertility: false });
    expect(getExpectedCycles(f, TODAY, 3)).toEqual([]);
  });
});
