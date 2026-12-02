import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateLoggedDays } from "../../src/data/schema";
import { getCycleHistory, getCycleStarts } from "../../src/domain/cycle";
import { getPeriodRange, getPredictionDays } from "../../src/domain/flow";
import type { IsoDate } from "../../src/domain/types";
import { appStateReducer } from "../../src/state/core";
import { addDays, differenceInDays } from "../../src/utils/date";
import { createAppState } from "../support/app";

vi.mock("../../src/data/schema", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/data/schema")>();
  return { ...actual, updateLoggedDays: vi.fn(actual.updateLoggedDays) };
});

beforeEach(() => {
  vi.mocked(updateLoggedDays).mockClear();
});

describe("range logging reconciles history once", () => {
  it("batches a whole period while keeping existing flow", () => {
    const state = createAppState({ intensityByDay: { "2026-03-05": "heavy" } });
    const next = appStateReducer(state, {
      type: "logPeriodRange",
      from: "2026-03-14",
      to: "2026-03-01",
      today: "2026-03-14",
    });
    expect(Object.keys(next.intensityByDay)).toHaveLength(14);
    expect(next.intensityByDay["2026-03-05"]).toBe("heavy");
    expect(updateLoggedDays).toHaveBeenCalledTimes(1);
  });

  it("returns the original state without reconciliation when nothing can be added", () => {
    const state = createAppState({ periodDays: ["2026-03-01"] });
    for (const [from, to] of [
      ["2026-03-01", "2026-03-01"],
      ["2026-03-15", "2026-03-20"],
    ] as const) {
      expect(appStateReducer(state, { type: "logPeriodRange", from, to, today: "2026-03-14" })).toBe(state);
    }
    expect(updateLoggedDays).not.toHaveBeenCalled();
  });

  it("matches individual logging for generated ranges, including interval exclusions", () => {
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { minLength: 60, maxLength: 60 }),
        fc.integer({ min: 0, max: 80 }),
        fc.integer({ min: 0, max: 13 }),
        (logged, offset, span) => {
          const days = logged.flatMap((yes, index) => (yes ? [addDays("2026-01-01", index)] : []));
          const state = createAppState({
            periodDays: days,
            settings: { calendarId: "00000000-0000-4000-8000-000000000001" },
            incompleteCycleStarts: getCycleHistory(days).map((cycle) => cycle.start),
          });
          const from = addDays("2026-01-01", offset);
          const to = addDays(from, span);
          const today: IsoDate = "2026-03-15";
          const expected = (getPeriodRange(from, to) ?? []).reduce(
            (next, day) =>
              day in next.intensityByDay ? next : appStateReducer(next, { type: "togglePeriodDay", day, today }),
            state,
          );
          const actual = appStateReducer(state, { type: "logPeriodRange", from, to, today });
          // Day by day, a bridged gap passes through a state with an extra cycle and drops the
          // calendar id. The range sees only the end state, so it may keep an id the walk dropped.
          const withoutId = (next: typeof state) => ({ ...next, settings: { ...next.settings, calendarId: null } });
          expect(withoutId(actual)).toEqual(withoutId(expected));
          // The range's own edit decides the id: kept when the new cycle starts only add newer
          // cycles or move each start by at most a week, dropped otherwise.
          const before = getCycleStarts(getPredictionDays(state.intensityByDay));
          const after = getCycleStarts(getPredictionDays(actual.intensityByDay));
          const appended = after.length > before.length && before.every((start, index) => after[index] === start);
          const corrected =
            after.length === before.length &&
            after.every((start, index) => Math.abs(differenceInDays(start, before[index] as IsoDate)) <= 7);
          expect(actual.settings.calendarId).toBe(appended || corrected ? state.settings.calendarId : null);
        },
      ),
      { numRuns: 300 },
    );
  });
});
