import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SCHEMA_VERSION, STORAGE_KEY } from "../../src/data/schema";
import { loadStoredState, saveAppState } from "../../src/data/storage";
import type { IsoDate } from "../../src/domain/types";
import { CycleHistory } from "../../src/features/today/CycleHistory";
import { useForecast } from "../../src/state/provider";
import { addDays } from "../../src/utils/date";
import { createAppState, renderWithAppState } from "../support/app";

function NextPeriod({ today }: { today: IsoDate }) {
  return <output aria-label="Next period">{useForecast(today).nextPeriod.date}</output>;
}

describe("CycleHistory", () => {
  it("explains how to build history until another period starts", () => {
    renderWithAppState(<CycleHistory today="2026-04-15" />, {
      state: createAppState({ periodDays: ["2026-04-01"] }),
    });
    expect(screen.getByText(/Log the start of another period/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("describes a single completed cycle without a count", () => {
    renderWithAppState(<CycleHistory today="2026-04-15" />, {
      state: createAppState({ periodDays: ["2026-02-01", "2026-03-01"], settings: { language: "en" } }),
    });
    expect(screen.getByText(/Your latest completed cycle\./)).toBeInTheDocument();
  });

  it("shows recorded intervals and reversibly excludes an incomplete cycle without removing logs", () => {
    const days = ["2026-01-01", "2026-01-29", "2026-03-01"] as const;
    renderWithAppState(<CycleHistory today="2026-04-15" />, {
      state: createAppState({ periodDays: [...days], settings: { language: "en" } }),
    });
    const table = screen.getByRole("table", { name: "Cycle history" });
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getByText("28")).toBeInTheDocument();
    expect(within(table).getByText("31")).toBeInTheDocument();
    const incomplete = screen.getByRole("checkbox", { name: "Incomplete cycle starting January 1, 2026" });
    fireEvent.click(incomplete);
    expect(incomplete).toBeChecked();
    expect(screen.getByText("Incomplete; excluded from estimates")).toBeInTheDocument();
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    expect(stored.incompleteCycleStarts).toEqual([days[0]]);
    expect(Object.keys(stored.intensityByDay)).toEqual(days);
    fireEvent.click(incomplete);
    expect(incomplete).not.toBeChecked();
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null").incompleteCycleStarts).toEqual([]);
  });

  it.each([true, false])("keeps the checkbox intent after another tab sets it to %s", (checked) => {
    const start = "2026-01-01";
    const state = createAppState({
      periodDays: [start, "2026-02-01"],
      incompleteCycleStarts: checked ? [] : [start],
    });
    renderWithAppState(<CycleHistory today="2026-04-15" />, { state });
    const checkbox = screen.getByRole("checkbox", { name: "Incomplete cycle starting January 1, 2026" });
    saveAppState({ ...state, incompleteCycleStarts: checked ? [start] : [] });

    fireEvent.click(checkbox);

    expect(loadStoredState().state.incompleteCycleStarts).toEqual(checked ? [start] : []);
  });

  it("leaves spotting and future logs out of completed cycles", () => {
    renderWithAppState(<CycleHistory today="2026-04-15" />, {
      state: createAppState({
        periodDays: ["2026-01-01", "2026-02-01", "2026-05-01"],
        intensityByDay: { "2026-01-15": "spotting" },
      }),
    });
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
    expect(screen.getByRole("table")).toHaveTextContent("31");
  });

  it("keeps the latest twelve completed intervals in chronological order", () => {
    renderWithAppState(<CycleHistory today="2027-04-15" />, {
      state: createAppState({
        periodDays: Array.from({ length: 14 }, (_, index) => addDays("2026-01-01", index * 28)),
        settings: { language: "en" },
      }),
    });
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(13);
    expect(rows[1]).toHaveTextContent("January 29, 2026");
    expect(
      screen.queryByRole("checkbox", { name: "Incomplete cycle starting January 1, 2026" }),
    ).not.toBeInTheDocument();
  });

  it("disables incomplete markers when a newer build owns the stored data", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...createAppState({ periodDays: ["2026-01-01", "2026-02-01"] }),
        schemaVersion: SCHEMA_VERSION + 1,
      }),
    );
    renderWithAppState(<CycleHistory today="2026-04-15" />);
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });

  it("suggests Incomplete for a cycle about twice the usual length until it is ticked", () => {
    const today = "2026-06-01";
    renderWithAppState(
      <>
        <CycleHistory today={today} />
        <NextPeriod today={today} />
      </>,
      {
        // 26, 28, 30, then 56 days: twice the median of 28.
        state: createAppState({
          periodDays: ["2026-01-01", "2026-01-27", "2026-02-24", "2026-03-26", "2026-05-21"],
          settings: { language: "en" },
        }),
      },
    );
    const hint = "About twice your usual length. If you missed logging a period, tick Incomplete.";
    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(screen.getAllByText(hint)).toHaveLength(1);
    expect(within(rows[4] as HTMLElement).getByText(hint)).toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Next period" })).toHaveTextContent("2026-06-19");
    const flagged = screen.getByRole("checkbox", { name: "Incomplete cycle starting March 26, 2026" });
    expect(flagged).toHaveAccessibleDescription(expect.stringContaining(hint));
    expect(
      screen.getByRole("checkbox", { name: "Incomplete cycle starting February 24, 2026" }),
    ).not.toHaveAccessibleDescription(expect.stringContaining(hint));
    // The row header names the length cell, so it must not carry the hint.
    expect(within(rows[4] as HTMLElement).getByRole("rowheader")).not.toHaveAccessibleName(
      expect.stringContaining(hint),
    );
    fireEvent.click(flagged);
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
    expect(screen.getByRole("status", { name: "Next period" })).toHaveTextContent("2026-06-18");
  });
});
