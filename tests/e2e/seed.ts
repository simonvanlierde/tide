import { expect, type Page } from "@playwright/test";
import { defaultAppState, SCHEMA_VERSION, STORAGE_KEY } from "../../src/data/schema";

// Every e2e run sees the same "today", so logged/predicted day counts never
// shift with the calendar date CI happens to run on.
export const FIXED_NOW = new Date("2026-04-15T12:00:00Z");
const FIXED_TODAY = "2026-04-15";

// A fresh cycle ending today, so every screen renders real content — a dial
// with a day, and a calendar with logged and predicted days.
const SEED_STATE = {
  schemaVersion: SCHEMA_VERSION,
  ...defaultAppState,
  intensityByDay: Object.fromEntries(
    ["2026-04-11", "2026-04-12", "2026-04-13", "2026-04-14", FIXED_TODAY].map((day) => [day, "medium"]),
  ),
  // A user who said yes to fertility estimates, so every estimate shows.
  settings: {
    ...defaultAppState.settings,
    showFertility: true,
    onboardingDismissed: true,
    calendarHelpDismissed: true,
  },
};

// Four five-day periods 28 days apart, the last ending Apr 3, so "today" falls between
// periods with a forecast on the dial. The review screenshots use it.
export const CYCLE_HISTORY: Record<string, string> = Object.fromEntries(
  ["2026-01-05", "2026-02-02", "2026-03-02", "2026-03-30"].flatMap((start) =>
    [0, 1, 2, 3, 4].map((i) => [new Date(Date.parse(start) + i * 864e5).toISOString().slice(0, 10), "medium"]),
  ),
);

// Three 28-day cycles, then 56 days with no logged period: the Cycle history table flags the
// Feb 2 cycle as a possible missed log.
export const MISSED_LOG_HISTORY: Record<string, string> = Object.fromEntries(
  ["2025-11-10", "2025-12-08", "2026-01-05", "2026-02-02", "2026-03-30"].flatMap((start) =>
    [0, 1, 2, 3, 4].map((i) => [new Date(Date.parse(start) + i * 864e5).toISOString().slice(0, 10), "medium"]),
  ),
);

// Three 28-day cycles, the last starting Mar 9: on Apr 15 the period is 9 days late.
export const LATE_HISTORY: Record<string, string> = Object.fromEntries(
  ["2026-01-12", "2026-02-09", "2026-03-09"].flatMap((start) =>
    [0, 1, 2, 3, 4].map((i) => [new Date(Date.parse(start) + i * 864e5).toISOString().slice(0, 10), "medium"]),
  ),
);

export async function seedAppState(
  page: Page,
  language = "system",
  settings: Record<string, unknown> = {},
  intensityByDay: Record<string, string> = SEED_STATE.intensityByDay,
) {
  await page.clock.setFixedTime(FIXED_NOW);
  await page.addInitScript(
    ({ key, state }) => {
      localStorage.setItem(key, JSON.stringify(state));
    },
    {
      key: STORAGE_KEY,
      state: { ...SEED_STATE, intensityByDay, settings: { ...SEED_STATE.settings, language, ...settings } },
    },
  );
}

/** The app state the page has saved, or an empty object before its first save. */
// biome-ignore lint/suspicious/noExplicitAny: specs read whichever fields they assert on.
export function readStored(page: Page): Promise<any> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), STORAGE_KEY);
}

/**
 * Opens `path` and waits until React has rendered the app, which happens after the
 * language catalog loads. A `page.evaluate` straight after `goto` can see an empty root.
 */
export async function openApp(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator(".tab-bar")).toBeVisible();
}
