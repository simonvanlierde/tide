import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TodayScreen } from "../../src/features/today/TodayScreen";
import {
  createAppState,
  createLearnedCycleState,
  LEARNED_PERIOD_DAYS,
  LEARNING_PERIOD_DAYS,
  renderWithAppState,
} from "../support/app";

async function openExplainer(state = createLearnedCycleState()) {
  const user = userEvent.setup();
  renderWithAppState(<TodayScreen today="2026-04-21" />, { state });
  await user.click(screen.getByRole("button", { name: /cycle insights/i }));
  // The sums are a section of the insights sheet, loaded with it.
  return within(await screen.findByRole("region", { name: /how was this worked out/i }));
}

describe("ForecastExplainer", () => {
  it("shows the cycle lengths, the median and the sum behind the date", async () => {
    const dialog = await openExplainer();

    // One completed cycle, 03-05 to 04-02.
    expect(dialog.getByText(/oldest first: 28 days/i)).toBeInTheDocument();
    expect(dialog.getByText(/median.*is 28 days/i)).toBeInTheDocument();
    expect(dialog.getByText(/started Thu, Apr 2\. Adding 28 days gives Thu, Apr 30/i)).toBeInTheDocument();
    // One full cycle: the table's ±5 days, and where that width comes from.
    expect(dialog.getByText(/usual range: Sat, Apr 25 to Tue, May 5, 5 days either side/i)).toHaveTextContent(
      /8 in 10 periods started within 5 days/i,
    );
    expect(dialog.getByRole("link", { name: /how the range was tested/i })).toHaveAttribute(
      "href",
      "https://github.com/simonvanlierde/tide/blob/main/docs/backtest.md#calibrated-ranges",
    );
    expect(dialog.queryByText(/your own cycles vary more/i)).not.toBeInTheDocument();
  });

  it("says when the range follows the person's own spread", async () => {
    // Cycles of 20, 20 and 37 days: the shown spread of 8.0 days is wider than the table's 4.
    const dialog = await openExplainer(
      createAppState({
        periodDays: ["2026-01-23", "2026-02-12", "2026-03-04", "2026-04-10"],
        settings: { showFertility: false },
      }),
    );

    expect(dialog.getByText(/8 days either side/i)).toHaveTextContent(
      /your own cycles vary more than that \(about 8 days\)/i,
    );
  });

  it("explains ovulation and the fertile window, next to the birth-control note", async () => {
    const dialog = await openExplainer();

    expect(dialog.getByText(/14 days before that: Thu, Apr 16/i)).toBeInTheDocument();
    expect(dialog.getByText(/5 days before to 1 after it: Sat, Apr 11 to Fri, Apr 17/i)).toHaveTextContent(
      /don't use it as birth control/i,
    );
  });

  it("says nothing about fertility while estimates are off", async () => {
    const dialog = await openExplainer(
      createAppState({
        periodDays: LEARNED_PERIOD_DAYS,
        settings: { showFertility: false },
      }),
    );

    expect(dialog.queryByText(/ovulation/i)).not.toBeInTheDocument();
    expect(dialog.queryByText(/fertile/i)).not.toBeInTheDocument();
  });

  it("names the 28-day default before a full cycle", async () => {
    const dialog = await openExplainer(
      createAppState({
        periodDays: LEARNING_PERIOD_DAYS,
        settings: { showFertility: true },
      }),
    );

    expect(dialog.getByText(/typical 28-day cycle/i)).toBeInTheDocument();
    expect(dialog.getByText(/6 days either side/i)).toBeInTheDocument();
    expect(dialog.queryByText(/median/i)).not.toBeInTheDocument();
  });

  it("is not offered while there is no estimate", async () => {
    const user = userEvent.setup();
    // One period long past its due date: history, but no forecast to explain.
    renderWithAppState(<TodayScreen today="2026-04-21" />, {
      state: createAppState({ periodDays: ["2026-01-05"] }),
    });

    await user.click(screen.getByRole("button", { name: /cycle insights/i }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /how was this worked out/i })).not.toBeInTheDocument();
  });
});
