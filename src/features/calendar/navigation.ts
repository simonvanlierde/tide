import type { MouseEvent } from "react";
import type { IsoDate, LoggedFlow } from "../../domain/types";
import { followAppLink, shouldHandleAppNavigation } from "../../ui/links";

// Keep health dates out of URLs and browser history. The token can only restore
// its date while this app instance is open.
const cycleHistoryDates = new Map<string, IsoDate>();

export function followCycleHistoryLink(event: MouseEvent<HTMLAnchorElement>, date: IsoDate) {
  if (!shouldHandleAppNavigation(event)) return;
  const cycleHistoryVisit = crypto.randomUUID();
  cycleHistoryDates.set(cycleHistoryVisit, date);
  const state = { cycleHistoryVisit };
  window.history.replaceState(state, "");
  followAppLink(event, state);
}

export function getCycleHistoryDate() {
  return cycleHistoryDates.get(window.history.state?.cycleHistoryVisit);
}

export function forgetUnloggedCycleHistoryDates(intensityByDay: Record<IsoDate, LoggedFlow>) {
  for (const [visit, date] of cycleHistoryDates) {
    if (!(date in intensityByDay) || intensityByDay[date] === "spotting") cycleHistoryDates.delete(visit);
  }
}

export function calendarDayId(date: IsoDate) {
  return `day-${date}`;
}
