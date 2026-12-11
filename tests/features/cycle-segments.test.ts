import { describe, expect, it } from "vitest";
import { forecast } from "../../src/domain/cycle";
import type { IsoDate, LoggedFlow } from "../../src/domain/types";
import { buildCycleSegments, getSegmentStatus } from "../../src/features/today/cycleSegments";
import { startsEndingOn } from "../support/cycles";

// Days logged with a one-tap (no level chosen).
function logged(days: IsoDate[]): Record<IsoDate, LoggedFlow> {
  return Object.fromEntries(days.map((day) => [day, null]));
}

describe("buildCycleSegments", () => {
  it("maps a learned cycle with logged days onto day segments", () => {
    const today: IsoDate = "2026-04-18";
    const periodDays: IsoDate[] = [...startsEndingOn("2026-04-02", [28, 29, 27]), "2026-04-03"];
    const summary = forecast({ fertility: true, today, periodDays });

    const segments = buildCycleSegments(summary, logged(periodDays), today);

    // 28-day learned cycle -> one segment per day, no phantom next-cycle day.
    expect(segments).toHaveLength(28);

    // Logged bleeding falls on cycle days 1 and 2 (2026-04-02 / 2026-04-03).
    expect(segments[0]).toEqual({
      dayNumber: 1,
      date: "2026-04-02",
      isCurrent: false,
      isPeriod: true,
      // No level recorded for the day: the ring still paints it as period
      // (base coral), it just doesn't claim an intensity.
      flow: null,
      isFertile: false,
      isOvulation: false,
    });
    expect(segments[1]?.isPeriod).toBe(true);
    expect(segments[2]?.isPeriod).toBe(false);

    // Today is cycle day 17.
    expect(segments[16]?.dayNumber).toBe(17);
    expect(segments[16]?.isCurrent).toBe(true);
    expect(segments[16]?.date).toBe(today);

    // Ovulation lands on cycle day 15. Cycle lengths [28,29,27] have sub-day
    // spread (stddev ≈ 0.8), which floors to no widening — a regular cycler keeps
    // the tight −5/+1 biological window, so the fertile window spans days 10-16.
    expect(segments[14]?.isOvulation).toBe(true);
    expect(segments.filter((s) => s.isFertile).map((s) => s.dayNumber)).toEqual([10, 11, 12, 13, 14, 15, 16]);
  });

  it("sizes the ring to a short learned cycle without padding to 28", () => {
    const today: IsoDate = "2026-06-06";
    const periodDays: IsoDate[] = [
      ...startsEndingOn("2026-06-01", [24, 24, 25]), // median 24
      "2026-06-02",
    ];
    const summary = forecast({ fertility: true, today, periodDays });

    const segments = buildCycleSegments(summary, logged(periodDays), today);

    // A 24-day cycle gets a 24-day ring — not the old 28-day floor. The next
    // period then lands on the day past the arc (the dial's nub), so the ring
    // holds no phantom "Period expected" tail inside it.
    expect(segments).toHaveLength(24);
    expect(segments.at(-1)?.date).toBe("2026-06-24");
    expect(summary.nextPeriod.date).toBe("2026-06-25");
    expect(segments.some((s) => getSegmentStatus(s, summary) === "status.periodExpected")).toBe(false);
  });

  it("maps a fallback 28-day cycle from a single logged start", () => {
    const today: IsoDate = "2026-04-19";
    const periodDays: IsoDate[] = ["2026-04-19", "2026-04-20"];
    const summary = forecast({ fertility: true, today, periodDays });

    const segments = buildCycleSegments(summary, logged(periodDays), today);

    expect(segments).toHaveLength(28);
    // Only the day on/before today counts as logged (2026-04-20 is in the future).
    expect(segments[0]).toMatchObject({
      dayNumber: 1,
      isPeriod: true,
      isCurrent: true,
    });
    expect(segments[14]?.isOvulation).toBe(true);
  });

  it("omits fertile and ovulation segments when fertility is hidden", () => {
    const today: IsoDate = "2026-04-18";
    const periodDays: IsoDate[] = ["2026-04-19", "2026-04-20"];
    const summary = forecast({ fertility: false, today, periodDays });

    const segments = buildCycleSegments(summary, logged(periodDays), today);

    expect(segments.some((segment) => segment.isFertile)).toBe(false);
    expect(segments.some((segment) => segment.isOvulation)).toBe(false);
  });

  it("returns a flat 28-day track when the cycle day is unknown", () => {
    const today: IsoDate = "2026-04-18";
    const summary = forecast({ fertility: true, today, periodDays: [] });

    const segments = buildCycleSegments(summary, logged([]), today);

    expect(segments).toHaveLength(28);
    expect(segments.every((s) => !s.isCurrent && !s.isPeriod && !s.isFertile && !s.isOvulation)).toBe(true);
    expect(segments.every((s) => s.date === null)).toBe(true);
  });
});

describe("getSegmentStatus", () => {
  const today: IsoDate = "2026-04-18";
  const periodDays: IsoDate[] = ["2026-03-05", "2026-04-02", "2026-04-03"];
  const summary = forecast({ fertility: true, today, periodDays });
  const segments = buildCycleSegments(summary, logged(periodDays), today);

  function statusOf(dayNumber: number) {
    const segment = segments[dayNumber - 1];
    if (!segment) {
      throw new Error(`no segment for day ${dayNumber}`);
    }
    return getSegmentStatus(segment, summary);
  }

  it("labels each kind of cycle day", () => {
    expect(statusOf(1)).toBe("status.period");
    expect(statusOf(5)).toBe("phase.follicular");
    expect(statusOf(10)).toBe("status.fertileWindow");
    expect(statusOf(15)).toBe("status.ovulationExpected");
    expect(statusOf(20)).toBe("phase.luteal");
  });

  it("marks overdue days past the predicted period start", () => {
    const overdueToday: IsoDate = "2026-05-01";
    const overdueSummary = forecast({
      fertility: true,
      today: overdueToday,
      periodDays,
    });
    const overdueSegments = buildCycleSegments(overdueSummary, logged(periodDays), overdueToday);

    // The expected start (2026-04-30) and every day after it; today itself
    // takes the heading's line instead (see the test below).
    const expectedStart = overdueSegments.at(-2);
    expect(expectedStart?.date).toBe("2026-04-30");
    expect(expectedStart && getSegmentStatus(expectedStart, overdueSummary)).toBe("status.periodExpected");
    const todaySegment = overdueSegments.at(-1);
    expect(todaySegment && getSegmentStatus(todaySegment, overdueSummary)).toBe("");
  });

  it("leaves today to the heading's phase line", () => {
    // Ovulation is estimated on 2026-03-12: the day before is "ovulation" by the
    // ±1-day phase rule, but drawn in the fertile window. Scrubbing onto today
    // must show the same word as the dial at rest.
    const ovulationToday: IsoDate = "2026-03-11";
    const ovulationSummary = forecast({
      fertility: true,
      today: ovulationToday,
      periodDays: startsEndingOn("2026-02-26", [28, 28, 28]),
    });
    const current = buildCycleSegments(ovulationSummary, logged([]), ovulationToday).find((s) => s.isCurrent);

    expect(ovulationSummary.ovulationDate).toBe("2026-03-12");
    expect(ovulationSummary.phaseLabel).toBe("ovulation");
    expect(current?.isFertile).toBe(true);
    expect(current && getSegmentStatus(current, ovulationSummary)).toBe("");
  });

  it("returns no status without cycle data", () => {
    const unknownSummary = forecast({ fertility: true, today, periodDays: [] });
    const unknownSegments = buildCycleSegments(unknownSummary, logged([]), today);

    expect(unknownSegments[0] && getSegmentStatus(unknownSegments[0], unknownSummary)).toBe("");
  });
});
