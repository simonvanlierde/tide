import { startTransition, useEffect, useMemo, useState } from "react";
import { getPeriodRange } from "../../domain/flow";
import type { IsoDate } from "../../domain/types";
import { selectForecast } from "../../state/core";
import { useAppState, useAppStateActions, useForecast, useLocale } from "../../state/provider";
import { addMonths, formatMonthLabel } from "../../utils/date";
import { buildCalendarCells, buildMonthDays, type DetailFilter, getVisibleStartRange } from "./calendar";

// The calendar screen's model, in two parts: `month` moves between months and
// `log` selects and logs days. Changing month clears what `log` is showing.
export function useCalendar(
  today: IsoDate,
  { focusDate, detailFilter = "" }: { focusDate?: IsoDate; detailFilter?: DetailFilter | "" } = {},
) {
  const state = useAppState();
  const forecast = useForecast(today);
  const log = useDayLog(today, forecast.nextPeriod.date);
  const month = useMonth(today, log.clear, focusDate);
  const { visibleMonth } = month;

  const { showCycleDayNumbers } = state.settings;
  const days = useMemo(
    () =>
      buildCalendarCells(
        buildMonthDays(visibleMonth, today),
        forecast,
        state.intensityByDay,
        showCycleDayNumbers,
        state.detailsByDay,
      ),
    [visibleMonth, today, forecast, state.intensityByDay, showCycleDayNumbers, state.detailsByDay],
  );
  const matchingDays = detailFilter
    ? new Set(
        days.flatMap(({ value }) => {
          const details = state.detailsByDay[value];
          return details?.mood === detailFilter || details?.symptoms?.some((symptom) => symptom === detailFilter)
            ? [value]
            : [];
        }),
      )
    : null;
  const hasFilterableDetails = useMemo(
    () => Object.values(state.detailsByDay).some(({ mood, symptoms }) => mood !== null || Boolean(symptoms?.length)),
    [state.detailsByDay],
  );
  const helpKey: string =
    (days[0]?.value ?? visibleMonth) > today
      ? "calendar.futureHelp"
      : !state.settings.calendarHelpDismissed
        ? "calendar.firstVisitHelp"
        : "calendar.tapHelp";

  return {
    days,
    helpKey,
    month,
    log,
    matchingDays,
    hasFilterableDetails,
    startRange: getVisibleStartRange(days, forecast),
  };
}

function useMonth(today: IsoDate, onChange: () => void, focusDate?: IsoDate) {
  const state = useAppState();
  const [visibleMonth, setVisibleMonth] = useState<IsoDate>(focusDate ?? today);
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  const locale = useLocale();
  const label = useMemo(() => formatMonthLabel(visibleMonth, locale), [visibleMonth, locale]);

  // keepPickerOpen lets the month/year dropdowns change one field at a time
  // without the panel closing between picks; chevrons and "Today" close it.
  // Takes an updater so held PageUp/PageDown and fast swipes step from the
  // latest month, not the last committed one — inside a transition several
  // pages can arrive before a commit.
  function setMonth(nextMonth: IsoDate | ((current: IsoDate) => IsoDate), keepPickerOpen = false) {
    startTransition(() => {
      setVisibleMonth(nextMonth);
      if (!keepPickerOpen) {
        setIsPickerOpen(false);
      }
      onChange();
    });
  }

  return {
    visibleMonth,
    label,
    // Same year-month as today → the "Today" reset would be a no-op, so the
    // screen hides it. IsoDate is YYYY-MM-DD, so the first 7 chars are the month.
    isCurrent: visibleMonth.slice(0, 7) === today.slice(0, 7),
    togglePicker() {
      setIsPickerOpen((open) => !open);
    },
    goToPrevious() {
      setMonth((current) => addMonths(current, -1));
    },
    goToNext() {
      setMonth((current) => addMonths(current, 1));
    },
    goToToday() {
      setMonth(today);
    },
    picker: {
      isPickerOpen,
      year: Number(visibleMonth.slice(0, 4)),
      monthIndex: Number(visibleMonth.slice(5, 7)) - 1,
      years: buildYearOptions(
        [...Object.keys(state.intensityByDay), ...Object.keys(state.detailsByDay)] as IsoDate[],
        today,
        visibleMonth,
      ),
      onSelect(year: number, monthIndex: number) {
        const month = String(monthIndex + 1).padStart(2, "0");
        setMonth(`${year}-${month}-01` as IsoDate, true);
      },
    },
  };
}

function useDayLog(today: IsoDate, nextPeriodDate: IsoDate | null) {
  const state = useAppState();
  const actions = useAppStateActions();
  const [selectedDay, setSelectedDay] = useState<IsoDate | null>(null);
  // Logging a past period in one go: null when not picking, else the first
  // day picked so far (null until tapped) and whether the last tap ran past
  // the cap.
  const [rangePick, setRangePick] = useState<{
    from: IsoDate | null;
    tooLong: boolean;
  } | null>(null);
  // The range just logged, and the days it added, for its status line and undo.
  const [justLoggedRange, setJustLoggedRange] = useState<{
    from: IsoDate;
    to: IsoDate;
    added: IsoDate[];
  } | null>(null);
  const isLogged = (day: IsoDate) => day in state.intensityByDay;

  // Compare within the same render as the new log, so the receipt never
  // briefly shows the old forecast status before adding its explanation.
  const [forecastBeforeLog, setForecastBeforeLog] = useState(nextPeriodDate);
  const forecastMoved = Boolean(justLoggedRange) && forecastBeforeLog !== nextPeriodDate;
  const [feedbackPaused, setFeedbackPaused] = useState(false);

  useEffect(() => {
    if (feedbackPaused || !justLoggedRange) return;
    const timer = window.setTimeout(() => {
      setJustLoggedRange(null);
    }, 10000);
    return () => window.clearTimeout(timer);
  }, [feedbackPaused, justLoggedRange]);

  // Drops the open flow picker and the just-logged status line. A range pick
  // stays open: a period can run across the month boundary.
  function clear() {
    setSelectedDay(null);
    setJustLoggedRange(null);
    setFeedbackPaused(false);
  }

  function pickRangeDay(from: IsoDate | null, day: IsoDate) {
    if (from === null) {
      setRangePick({ from: day, tooLong: false });
      return;
    }
    const range = getPeriodRange(from, day);
    if (!range) {
      setRangePick({ from, tooLong: true });
      return;
    }
    const before = actions.logPeriodRange(from, day, today);
    setRangePick(null);
    if (before.readOnly || before.recoveryRequired) return;
    const added = range.filter((entry) => entry <= today && !(entry in before.state.intensityByDay));
    setForecastBeforeLog(before.state === state ? nextPeriodDate : selectForecast(before.state, today).nextPeriod.date);
    if (added.length > 0) actions.setSetting("calendarHelpDismissed", true);
    setJustLoggedRange({ from: range[0] as IsoDate, to: range.at(-1) as IsoDate, added });
  }

  return {
    selectedDay,
    forecastMoved,
    setFeedbackPaused,
    rangePick,
    justLoggedRange,
    clear,
    selectRangeDay(day: IsoDate) {
      if (!rangePick || day > today) return;
      setJustLoggedRange(null);
      pickRangeDay(rangePick.from, day);
    },
    startRangePick() {
      setRangePick({ from: null, tooLong: false });
      clear();
    },
    cancelRangePick() {
      setRangePick(null);
    },
    openDay(day: IsoDate) {
      if (day > today && !isLogged(day) && !state.detailsByDay[day]) return;
      clear();
      setRangePick(null);
      setSelectedDay(day);
    },
    closePicker() {
      setSelectedDay(null);
    },
    undoJustLogged() {
      // Keep days already logged before the range and days whose flow changed since.
      if (justLoggedRange?.added.length) actions.undoPeriodRange(justLoggedRange.added);
      setJustLoggedRange(null);
      setFeedbackPaused(false);
    },
  };
}

// Years padded on each side of the covered span, so a user who started logging
// in January can still reach the year before, and there's always a year ahead.
const YEAR_BUFFER = 1;

// Years offered by the jump-to-month picker. The span always covers every logged
// or diary year, the current year, the month currently on screen, and the years between
// them; YEAR_BUFFER pads each end. So an old backup spanning 2022–2024 in 2026
// yields 2021–2027.
function buildYearOptions(savedDays: IsoDate[], today: IsoDate, visibleMonth: IsoDate): number[] {
  const years = [
    Number(today.slice(0, 4)),
    Number(visibleMonth.slice(0, 4)),
    ...savedDays.map((day) => Number(day.slice(0, 4))),
  ];
  const min = Math.min(...years) - YEAR_BUFFER;
  const max = Math.max(...years) + YEAR_BUFFER;
  return Array.from({ length: max - min + 1 }, (_, index) => min + index);
}
