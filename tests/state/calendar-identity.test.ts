import { describe, expect, it } from "vitest";
import { updateLoggedDays } from "../../src/data/schema";
import { keepDeviceSettings, mergeImportedDays } from "../../src/data/transfer";
import type { AppState, IsoDate } from "../../src/domain/types";
import { appStateReducer } from "../../src/state/core";
import { createAppState } from "../support/app";

const calendarId = "3f2b8c1e-9a4d-4e7b-b6f0-2c5d8a1e7f93";
const fileId = "7f0c6b0e-3f0e-4a2e-9a55-0d3a5f5d1a11";
const today = "2026-04-26";
const initial = (periodDays: IsoDate[] = ["2026-03-01", "2026-03-29"]) =>
  createAppState({ periodDays, settings: { calendarId } });
const log = (state: AppState, day: IsoDate) =>
  appStateReducer(state, { type: "logPeriodRange", from: day, to: day, today });
const remove = (state: AppState, day: IsoDate) => appStateReducer(state, { type: "removePeriodDays", days: [day] });
const moveStart = (state: AppState, from: IsoDate, to: IsoDate) => {
  const { [from]: flow = "medium", ...rest } = state.intensityByDay;
  return updateLoggedDays(state, { ...rest, [to]: flow });
};
const restore = (periodDays: IsoDate[], id: string | null) =>
  keepDeviceSettings(initial(), createAppState({ periodDays, settings: { calendarId: id } }));
const three = () => initial(["2026-02-01", "2026-03-01", "2026-03-29"]);

// A cycle number names an exported event, so an edit that renumbers cycles needs a new id.
describe("calendar event identity", () => {
  it.each<[string, () => AppState, string | null]>([
    ["log a newer period", () => log(initial(), "2026-04-26"), calendarId],
    ["undo that newer period", () => remove(log(initial(), "2026-04-26"), "2026-04-26"), calendarId],
    ["remove the newest of three periods", () => remove(three(), "2026-03-29"), calendarId],
    ["remove the middle of three periods", () => remove(three(), "2026-03-01"), null],
    ["move a start by 1 day", () => moveStart(initial(), "2026-03-29", "2026-03-30"), calendarId],
    ["move a start by 7 days", () => moveStart(initial(), "2026-03-29", "2026-04-05"), calendarId],
    ["move a start by 8 days", () => moveStart(initial(), "2026-03-29", "2026-04-06"), null],
    ["log a period before the oldest", () => log(initial(), "2026-02-01"), null],
    ["remove the oldest period", () => remove(initial(), "2026-03-01"), null],
    [
      "edit flow and incomplete markers",
      () => {
        const flow = appStateReducer(initial(), {
          type: "setDayIntensity",
          day: "2026-03-01",
          intensity: "heavy",
          today,
        });
        return appStateReducer(flow, {
          type: "setIncompleteCycle",
          start: "2026-03-01",
          end: "2026-03-29",
          incomplete: true,
          today,
        });
      },
      calendarId,
    ],
    [
      "merge older history",
      () => keepDeviceSettings(initial(), mergeImportedDays(initial(), { "2026-02-01": null })),
      null,
    ],
    [
      "merge newer days only",
      () => keepDeviceSettings(initial(), mergeImportedDays(initial(), { "2026-04-26": null })),
      calendarId,
    ],
    ["restore a file with its own id", () => restore(["2026-01-01"], fileId), fileId],
    [
      "restore a file without an id that extends this history",
      () => restore(["2026-03-01", "2026-03-29", "2026-04-26"], null),
      calendarId,
    ],
    ["restore an unrelated file without an id", () => restore(["2025-06-01", "2025-07-01"], null), null],
  ])("%s", (_edit, edit, expected) => {
    expect(edit().settings.calendarId).toBe(expected);
  });
});
