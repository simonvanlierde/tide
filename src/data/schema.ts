import { getCycleHistory, getCycleStarts } from "../domain/cycle";
import { type DailyDetails, hasDailyDetails, normalizeDailyDetails } from "../domain/diary";
import { FLOW_INTENSITIES, getPredictionDays } from "../domain/flow";
import type { AppSettings, AppState, FlowIntensity, IsoDate, LoggedFlow, ThemePreference } from "../domain/types";
import { type LanguagePreference, SUPPORTED_LANGUAGES } from "../i18n";
import { differenceInDays } from "../utils/date";

export const LEGACY_STORAGE_KEY = "tide.period-tracker.state";
// A separate generation keeps pre-versioning tabs from rewriting current data.
export const STORAGE_KEY = "tide.period-tracker.state.v1";

// The stored shape this build reads and writes. Bump it when a change would
// lose data in an older build that rewrites the blob with only the fields it
// knows. Blobs from before versioning have no schemaVersion and read as 0.
// 2: showFertility can be null (not asked yet); see normalizeAppState.
// 3: incomplete cycle markers and local backup dates.
// 4: independent daily symptoms, mood, and notes.
// 5: local onboarding and calendar guidance dismissal.
export const SCHEMA_VERSION = 5;

export const THEME_PREFERENCES: ThemePreference[] = ["system", "light", "dark"];
export const LANGUAGE_PREFERENCES: LanguagePreference[] = ["system", ...SUPPORTED_LANGUAGES];

export const defaultAppState: AppState = {
  intensityByDay: {},
  detailsByDay: {},
  incompleteCycleStarts: [],
  settings: {
    onboardingDismissed: false,
    calendarHelpDismissed: false,
    dismissedOn: null,
    lastBackupOn: null,
    backupReminderDismissedOn: null,
    showFertility: null,
    showCycleDayNumbers: true,
    theme: "system",
    language: "system",
    calendarId: null,
  },
};

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// crypto.randomUUID's shape. It goes into calendar-file lines as is, so a
// backup can't put anything else there.
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) {
    return false;
  }
  // Round-trip so an overflowing day ("2023-02-29") is rejected rather than
  // rolled over by Date.parse into a date that never matches its own key.
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

const isFlow = (value: unknown): value is FlowIntensity => FLOW_INTENSITIES.includes(value as FlowIntensity);

// null is a logged day with no chosen level; any other non-flow value is junk.
export const isLoggedFlow = (value: unknown): value is LoggedFlow => value === null || isFlow(value);

// Normalize the logged days into the single date -> flow map. Its keys are the
// logged days and its values their flow levels; any invalid entry is dropped.
export function normalizeIntensityByDay(intensityByDay: unknown): Record<IsoDate, LoggedFlow> {
  const levels =
    intensityByDay && typeof intensityByDay === "object" ? (intensityByDay as Record<string, unknown>) : {};
  const result: Record<IsoDate, LoggedFlow> = {};

  for (const [day, level] of Object.entries(levels)) {
    if (isIsoDate(day) && isLoggedFlow(level)) {
      result[day] = level;
    }
  }

  return result;
}

export function normalizeSettings(settings: unknown): AppSettings {
  const candidate = settings && typeof settings === "object" ? (settings as Partial<AppSettings>) : {};

  return {
    // Missing flags belong to an established installation, which needs no tour.
    onboardingDismissed: typeof candidate.onboardingDismissed === "boolean" ? candidate.onboardingDismissed : true,
    calendarHelpDismissed:
      typeof candidate.calendarHelpDismissed === "boolean" ? candidate.calendarHelpDismissed : true,
    dismissedOn: isIsoDate(candidate.dismissedOn) ? candidate.dismissedOn : defaultAppState.settings.dismissedOn,
    lastBackupOn: isIsoDate(candidate.lastBackupOn) ? candidate.lastBackupOn : null,
    backupReminderDismissedOn: isIsoDate(candidate.backupReminderDismissedOn)
      ? candidate.backupReminderDismissedOn
      : null,
    showFertility:
      typeof candidate.showFertility === "boolean" ? candidate.showFertility : defaultAppState.settings.showFertility,
    showCycleDayNumbers:
      typeof candidate.showCycleDayNumbers === "boolean"
        ? candidate.showCycleDayNumbers
        : defaultAppState.settings.showCycleDayNumbers,
    theme: THEME_PREFERENCES.includes(candidate.theme as ThemePreference)
      ? (candidate.theme as ThemePreference)
      : defaultAppState.settings.theme,
    language: LANGUAGE_PREFERENCES.includes(candidate.language as LanguagePreference)
      ? (candidate.language as LanguagePreference)
      : defaultAppState.settings.language,
    calendarId:
      typeof candidate.calendarId === "string" && UUID_RE.test(candidate.calendarId)
        ? candidate.calendarId
        : defaultAppState.settings.calendarId,
  };
}

export function normalizeAppState(state: unknown): AppState {
  if (!state || typeof state !== "object") {
    return defaultAppState;
  }
  const version = "schemaVersion" in state && typeof state.schemaVersion === "number" ? state.schemaVersion : 0;

  // Pre-release builds persisted a { version, state } envelope; unwrap it so
  // upgrading users keep their logged history.
  const candidate = (
    "state" in state && state.state && typeof state.state === "object" ? state.state : state
  ) as Partial<AppState> & { days?: unknown };

  const settings = normalizeSettings(candidate.settings);
  // Before version 2, showFertility defaulted to true without anyone being
  // asked. Turn that default back into "not asked" so estimates need a choice; a
  // false was a choice made in Settings and stays.
  if (version < 2 && settings.showFertility) {
    settings.showFertility = null;
  }

  // Backups use `days`; current state uses `intensityByDay`.
  const rawDays = candidate.days ?? candidate.intensityByDay;
  const intensityByDay = normalizeIntensityByDay(rawDays);
  const detailsByDay: Record<IsoDate, DailyDetails> = {};
  if (candidate.detailsByDay && typeof candidate.detailsByDay === "object" && !Array.isArray(candidate.detailsByDay)) {
    for (const [day, value] of Object.entries(candidate.detailsByDay)) {
      const details = normalizeDailyDetails(value);
      if (isIsoDate(day) && details && hasDailyDetails(details)) detailsByDay[day] = details;
    }
  }
  // Dropped logs may have been interval boundaries; their markers cannot safely survive.
  // A key that is not a date was never a boundary, so it doesn't count.
  const logsUnchanged =
    rawDays &&
    typeof rawDays === "object" &&
    Object.keys(rawDays).filter(isIsoDate).length === Object.keys(intensityByDay).length;
  const markers =
    logsUnchanged && Array.isArray(candidate.incompleteCycleStarts)
      ? candidate.incompleteCycleStarts.filter(isIsoDate)
      : [];
  return {
    intensityByDay,
    detailsByDay,
    incompleteCycleStarts: getCycleHistory(getPredictionDays(intensityByDay), markers)
      .filter((cycle) => cycle.incomplete)
      .map((cycle) => cycle.start),
    settings,
  };
}

// Largest move of a cycle start, in days, that still counts as correcting the same cycle.
const MAX_START_CORRECTION = 7;

// A cycle number names an exported calendar event, so a history keeps its calendar id only
// while the numbers still name the same cycles: a newer cycle added or the newest removed (one
// list is a prefix of the other), or the same count with each start moved by a few days.
// NOTE: one start removed and another added elsewhere in one edit keeps the numbers.
export function keepsCycleNumbers(previousStarts: IsoDate[], nextStarts: IsoDate[]): boolean {
  const prefix = (short: IsoDate[], long: IsoDate[]) => short.every((start, index) => long[index] === start);
  if (prefix(previousStarts, nextStarts) || prefix(nextStarts, previousStarts)) return true;
  return (
    nextStarts.length === previousStarts.length &&
    nextStarts.every(
      (start, index) => Math.abs(differenceInDays(start, previousStarts[index] as IsoDate)) <= MAX_START_CORRECTION,
    )
  );
}

// A marker belongs to an interval, not just a date. Changed boundaries need a new choice.
export function updateLoggedDays(state: AppState, intensityByDay: AppState["intensityByDay"]): AppState {
  const previousDays = getPredictionDays(state.intensityByDay);
  const nextDays = getPredictionDays(intensityByDay);
  const previous = getCycleHistory(previousDays, state.incompleteCycleStarts);
  const next = new Map(getCycleHistory(nextDays).map((cycle) => [cycle.start, cycle.end]));
  const renumbered = !keepsCycleNumbers(getCycleStarts(previousDays), getCycleStarts(nextDays));
  return {
    ...state,
    intensityByDay,
    settings: renumbered ? { ...state.settings, calendarId: null } : state.settings,
    incompleteCycleStarts: previous
      .filter((cycle) => cycle.incomplete && next.get(cycle.start) === cycle.end)
      .map((cycle) => cycle.start),
  };
}
