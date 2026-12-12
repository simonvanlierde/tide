import { isIsoDate, updateLoggedDays } from "../data/schema";
import { forecast, getCycleHistory } from "../domain/cycle";
import { type DailyDetails, hasDailyDetails, normalizeDailyDetails } from "../domain/diary";
import { getPeriodRange, getPredictionDays } from "../domain/flow";
import type { AppSettings, AppState, FlowIntensity, IsoDate, LoggedFlow } from "../domain/types";

// One action per settings field, typed so each key only takes its own value.
type SetSettingAction = {
  [K in keyof AppSettings]: {
    type: "setSetting";
    key: K;
    value: AppSettings[K];
  };
}[keyof AppSettings];

export type AppStateAction =
  | { type: "setDayDetails"; day: IsoDate; details: DailyDetails; today: IsoDate }
  | {
      type: "setDayIntensity";
      day: IsoDate;
      intensity: FlowIntensity;
      today: IsoDate;
    }
  | { type: "logPeriodRange"; from: IsoDate; to: IsoDate; today: IsoDate; flow?: LoggedFlow }
  | { type: "removePeriodDays"; days: IsoDate[]; onlyUnspecified?: boolean }
  | { type: "setIncompleteCycle"; start: IsoDate; end: IsoDate; incomplete: boolean; today: IsoDate }
  | { type: "dismissReminder"; today: IsoDate }
  | SetSettingAction
  | { type: "importState"; state: AppState };

export function appStateReducer(state: AppState, action: AppStateAction): AppState {
  switch (action.type) {
    case "setDayDetails": {
      const details = normalizeDailyDetails(action.details);
      if (!isIsoDate(action.day) || action.day > action.today || !details) return state;
      const previous = state.detailsByDay[action.day];
      if (
        previous &&
        previous.note === details.note &&
        previous.mood === details.mood &&
        (previous.symptoms === details.symptoms ||
          (previous.symptoms?.length === details.symptoms?.length &&
            previous.symptoms?.every((symptom, index) => symptom === details.symptoms?.[index])))
      )
        return state;
      const detailsByDay = { ...state.detailsByDay };
      if (hasDailyDetails(details)) detailsByDay[action.day] = details;
      else delete detailsByDay[action.day];
      return { ...(hasDailyDetails(details) ? dismissOnboarding(state) : state), detailsByDay };
    }
    case "setDayIntensity": {
      if (!isIsoDate(action.day)) return state;
      // The gauge only appears once a day is logged, but stay robust: never set
      // a level on a future, un-logged day.
      const isLogged = action.day in state.intensityByDay;
      if (!isLogged && action.day > action.today) {
        return state;
      }

      return updateLoggedDays(isLogged ? state : dismissOnboarding(state), {
        ...state.intensityByDay,
        [action.day]: action.intensity,
      });
    }

    case "logPeriodRange": {
      if (!isIsoDate(action.from) || !isIsoDate(action.to)) return state;
      const intensityByDay = { ...state.intensityByDay };
      let changed = false;
      for (const day of getPeriodRange(action.from, action.to) ?? []) {
        if (day <= action.today && !(day in intensityByDay)) {
          intensityByDay[day] = action.flow ?? null;
          changed = true;
        }
      }
      return changed ? updateLoggedDays(dismissOnboarding(state), intensityByDay) : state;
    }

    case "removePeriodDays": {
      const days = action.days.filter((day) => {
        const flow = state.intensityByDay[day];
        return flow !== undefined && (!action.onlyUnspecified || flow === null);
      });
      if (days.length === 0) return state;
      const intensityByDay = { ...state.intensityByDay };
      for (const day of days) delete intensityByDay[day];
      return updateLoggedDays(state, intensityByDay);
    }

    case "setIncompleteCycle": {
      const { start, end, incomplete } = action;
      const marked = state.incompleteCycleStarts.includes(start);
      if (marked === incomplete) return state;
      const completed = selectCycleHistory(state, action.today);
      if (!completed.some((cycle) => cycle.start === start && cycle.end === end)) return state;
      return {
        ...state,
        incompleteCycleStarts: incomplete
          ? [...state.incompleteCycleStarts, start].sort()
          : state.incompleteCycleStarts.filter((day) => day !== start),
      };
    }

    case "dismissReminder":
      return {
        ...state,
        settings: { ...state.settings, dismissedOn: action.today },
      };

    case "setSetting":
      return {
        ...state,
        settings: { ...state.settings, [action.key]: action.value },
      };

    // Wholesale replace: the imported state is already normalized by the caller.
    case "importState":
      return action.state;
  }
}

function dismissOnboarding(state: AppState): AppState {
  return state.settings.onboardingDismissed
    ? state
    : { ...state, settings: { ...state.settings, onboardingDismissed: true } };
}

export function selectForecast(
  state: Pick<AppState, "intensityByDay" | "incompleteCycleStarts"> & { settings: Pick<AppSettings, "showFertility"> },
  today: IsoDate,
) {
  return forecast({
    today,
    incompleteCycleStarts: state.incompleteCycleStarts,
    periodDays: getPredictionDays(state.intensityByDay),
    // null (not asked yet) counts as off.
    fertility: state.settings.showFertility === true,
  });
}

/** Completed cycles up to today, oldest first, with the incomplete ones flagged. */
export function selectCycleHistory(state: Pick<AppState, "intensityByDay" | "incompleteCycleStarts">, today: IsoDate) {
  return getCycleHistory(
    getPredictionDays(state.intensityByDay).filter((day) => day <= today),
    state.incompleteCycleStarts,
  );
}
