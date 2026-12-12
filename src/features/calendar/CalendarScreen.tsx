import { CalendarRange, Check, ChevronDown, ChevronLeft, ChevronRight, NotebookPen } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type TouchEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { MOODS, SYMPTOMS } from "../../domain/diary";
import { MAX_PERIOD_RANGE_DAYS } from "../../domain/flow";
import type { IsoDate } from "../../domain/types";
import { useAppStateActions, useLocale, useT } from "../../state/provider";
import { useToday } from "../../state/useToday";
import { AppIcon } from "../../ui/icons";
import { formatMonthDay, formatShortDate } from "../../utils/date";
import { DayEditor } from "../log/DayEditor";
import { CalendarGrid } from "./CalendarGrid";
import { CalendarMonthPicker } from "./CalendarMonthPicker";
import type { CalendarCell, DetailFilter } from "./calendar";
import { useCalendar } from "./useCalendar";

const GRID_TAB_STOP = '.calendar-grid__day[tabindex="0"]';

interface CalendarScreenProps {
  today?: IsoDate;
  focusDate?: IsoDate;
}

export function CalendarScreen(props: CalendarScreenProps) {
  const liveToday = useToday();
  const today = props.today ?? liveToday;
  const focusDate = props.focusDate && props.focusDate <= today ? props.focusDate : undefined;
  const [detailFilter, setDetailFilter] = useState<DetailFilter | "">("");
  const { days, helpKey, month, log, matchingDays, hasFilterableDetails, startRange } = useCalendar(today, {
    focusDate,
    detailFilter,
  });
  const actions = useAppStateActions();
  const t = useT();
  const locale = useLocale();
  const articleRef = useRef<HTMLElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const wantPinpoint = useRef(false);
  const gridPagingFrom = useRef<IsoDate | null>(null);
  const [editorSection, setEditorSection] = useState<"bleeding" | "details">("bleeding");
  // The day the floating editor keeps in view: the selected one, or the one arrow keys moved to.
  const [reveal, setReveal] = useState<HTMLElement | null>(null);

  // A layout effect, so the editor never reveals the previous day's cell in between.
  useLayoutEffect(() => {
    const index = log.selectedDay ? days.findIndex((entry) => entry.value === log.selectedDay) : -1;
    setReveal(articleRef.current?.querySelectorAll<HTMLElement>(".calendar-grid__day")[index] ?? null);
  }, [days, log.selectedDay]);

  // The previously focused cell may disappear when keyboard paging changes the month.
  useLayoutEffect(() => {
    if (!gridPagingFrom.current || gridPagingFrom.current === month.visibleMonth) return;
    gridPagingFrom.current = null;
    const article = articleRef.current;
    (
      article?.querySelector<HTMLElement>(GRID_TAB_STOP) ??
      article?.querySelector<HTMLElement>(".calendar__month-button")
    )?.focus();
  }, [month.visibleMonth]);

  // Pop the today cell so people see exactly where they landed after "Today".
  // goToToday changes the month inside a transition, so wait for the current
  // month to actually render (month.isCurrent flips true) before reaching for
  // the cell. Skip the pop under reduced motion, but still clear the request.
  useEffect(() => {
    if (!wantPinpoint.current || !month.isCurrent) {
      return;
    }
    wantPinpoint.current = false;
    if (prefersReducedMotion()) {
      return;
    }
    const cell = articleRef.current?.querySelector<HTMLElement>(".calendar-grid__day.is-today");
    if (typeof cell?.animate === "function") {
      cell.animate([{ transform: "scale(1)" }, { transform: "scale(1.18)" }, { transform: "scale(1)" }], {
        duration: 460,
        easing: "ease-out",
      });
    }
  }, [month.isCurrent]);

  function handleGoToToday() {
    wantPinpoint.current = true;
    month.goToToday();
  }

  // Picking a range happens on the grid, so start there: focus its tab stop.
  function handleStartRange() {
    log.startRangePick();
    articleRef.current?.querySelector<HTMLElement>(GRID_TAB_STOP)?.focus();
  }

  function focusDay(day: IsoDate | null) {
    const cells = articleRef.current?.querySelectorAll<HTMLButtonElement>(".calendar-grid__day");
    const cell = cells?.[days.findIndex((entry) => entry.value === day)];
    const fallback = articleRef.current?.querySelector<HTMLElement>(
      '.calendar-grid__day[tabindex="0"]:not(.is-future)',
    );
    (
      (cell?.disabled ? null : cell) ??
      fallback ??
      articleRef.current?.querySelector<HTMLElement>(".calendar__nav")
    )?.focus();
  }

  function handleUndo() {
    const day = log.justLoggedRange?.from ?? null;
    log.undoJustLogged();
    focusDay(day);
  }

  function handleTouchStart(event: TouchEvent) {
    const touch = event.touches[0];
    if (touch) {
      touchStart.current = { x: touch.clientX, y: touch.clientY };
    }
  }

  // A mostly-horizontal swipe flips the month; swipe left for next (pages
  // forward), right for previous. Small or vertical drags are ignored so taps
  // and scrolls still work.
  function handleTouchEnd(event: TouchEvent) {
    const start = touchStart.current;
    touchStart.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) {
      return;
    }

    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) <= Math.abs(dy)) {
      return;
    }

    if (dx < 0) {
      month.goToNext();
    } else {
      month.goToPrevious();
    }
  }

  // PageUp/PageDown change month (the ARIA date-grid convention). Arrow keys are
  // left alone — the flow gauge is a radiogroup that owns them. Skip the picker's
  // month/year dropdowns, which handle their own keys.
  function handleKeyDown(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (
      log.selectedDay &&
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Tab"].includes(event.key)
    ) {
      requestAnimationFrame(() =>
        setReveal((cell) => document.activeElement?.closest<HTMLElement>(".calendar-grid__day") ?? cell),
      );
    }
    if (event.key === "Escape" && log.selectedDay) {
      event.preventDefault();
      const day = log.selectedDay;
      log.closePicker();
      focusDay(day);
      return;
    }
    if (
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement ||
      event.target instanceof HTMLTextAreaElement
    ) {
      return;
    }
    if (event.key === "Escape" && log.rangePick) {
      log.cancelRangePick();
    } else if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      if (event.target instanceof HTMLElement && event.target.matches(".calendar-grid__day")) {
        gridPagingFrom.current = month.visibleMonth;
      }
      if (event.key === "PageUp") month.goToPrevious();
      else month.goToNext();
    }
  }

  return (
    <section className="utility-screen calendar-screen">
      <h1 className="visually-hidden">{t("calendar.title")}</h1>
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: PageUp/PageDown month paging is a keyboard convenience layered over the buttons below; the calendar stays fully operable via those focusable controls. */}
      <article ref={articleRef} className="utility-card calendar" onKeyDown={handleKeyDown}>
        {/* Two columns on a wide shell: the month, then the day editor or the calendar's actions. */}
        <div className="calendar__month">
          <div className="calendar__header" data-testid="calendar-header">
            <button
              type="button"
              className="calendar__nav"
              aria-label={t("calendar.previousMonth")}
              onClick={month.goToPrevious}
            >
              <ChevronLeft aria-hidden="true" size={18} />
            </button>
            <button
              type="button"
              className="calendar__month-button"
              aria-expanded={month.picker.isPickerOpen}
              aria-controls="calendar-month-picker"
              onClick={month.togglePicker}
            >
              {month.label}
              <ChevronDown aria-hidden="true" size={16} className="calendar__month-caret" />
            </button>
            <button
              type="button"
              className="calendar__nav"
              aria-label={t("calendar.nextMonth")}
              onClick={month.goToNext}
            >
              <ChevronRight aria-hidden="true" size={18} />
            </button>
          </div>
          <CalendarMonthPicker {...month.picker} />
          <div className="calendar-swipe" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
            <CalendarGrid
              days={days}
              matchingDays={matchingDays}
              focusDate={focusDate}
              selectedDay={log.selectedDay ?? log.rangePick?.from ?? null}
              onSelectDay={(day) => {
                const cell = days.find((entry) => entry.value === day);
                if (log.rangePick) {
                  log.selectRangeDay(day);
                } else {
                  if (!log.selectedDay) setEditorSection(cell?.hasDetails && !cell.isLogged ? "details" : "bleeding");
                  log.openDay(day);
                }
              }}
            />
          </div>
          <CalendarLegend days={days} isFiltering={matchingDays !== null} />
          {startRange ? (
            <p className="calendar__start-range">
              {t(startRange.isFallback ? "calendar.startRangeFallback" : "calendar.startRange", {
                from: formatMonthDay(startRange.from, locale),
                to: formatMonthDay(startRange.to, locale),
              })}
            </p>
          ) : null}
          {hasFilterableDetails || detailFilter ? (
            <CalendarDetailsFilter
              value={detailFilter}
              matchCount={matchingDays?.size ?? null}
              onChange={(value) => {
                setDetailFilter(value);
                if (!value && !hasFilterableDetails) focusDay(log.selectedDay);
              }}
            />
          ) : null}
        </div>
        <div className="calendar__side">
          {log.selectedDay ? (
            <DayEditor
              day={log.selectedDay}
              today={today}
              initialSection={editorSection}
              reveal={reveal}
              onLog={() => actions.setSetting("calendarHelpDismissed", true)}
              onClose={() => {
                const day = log.selectedDay;
                log.closePicker();
                focusDay(day);
              }}
            />
          ) : log.rangePick ? (
            <p className="supporting-note calendar__help" role="status">
              {log.rangePick.from === null
                ? t("calendar.rangePickFirst")
                : t(log.rangePick.tooLong ? "calendar.rangeTooLong" : "calendar.rangePickLast", {
                    date: formatShortDate(log.rangePick.from, locale),
                    max: MAX_PERIOD_RANGE_DAYS,
                  })}
            </p>
          ) : log.justLoggedRange ? (
            <CalendarFeedback onPause={log.setFeedbackPaused}>
              {t(log.forecastMoved ? "calendar.justLoggedForecast" : "calendar.justLogged", {
                date: `${formatShortDate(log.justLoggedRange.from, locale)} – ${formatShortDate(log.justLoggedRange.to, locale)}`,
              })}{" "}
              <button type="button" className="text-action calendar__undo" onClick={handleUndo}>
                {t("calendar.undo")}
              </button>
            </CalendarFeedback>
          ) : helpKey === "calendar.tapHelp" ? null : (
            // First-use help lasts until a Calendar bleeding log; future months
            // keep their separate explanation.
            <p className="supporting-note calendar__help">{t(helpKey)}</p>
          )}
          {month.isCurrent ? null : (
            <button
              type="button"
              className="calendar__today"
              aria-label={t("calendar.goToCurrentMonth")}
              onClick={handleGoToToday}
            >
              {t("calendar.today")}
            </button>
          )}
          {log.selectedDay ? null : (
            <div className="calendar__actions">
              {/* Keep the same button when it becomes Cancel, so focus stays put. */}
              <button
                type="button"
                className="calendar__action"
                onClick={log.rangePick ? log.cancelRangePick : handleStartRange}
              >
                {log.rangePick ? null : <CalendarRange aria-hidden="true" size={18} strokeWidth={1.8} />}
                {t(log.rangePick ? "common.cancel" : "calendar.logRange")}
              </button>
            </div>
          )}
        </div>
      </article>
    </section>
  );
}

function CalendarDetailsFilter({
  value,
  matchCount,
  onChange,
}: {
  value: DetailFilter | "";
  matchCount: number | null;
  onChange: (value: DetailFilter | "") => void;
}) {
  const t = useT();
  return (
    <div className="calendar-filter">
      <label className="calendar-filter__field">
        <span>{t("calendar.filterDetails")}</span>
        <select
          className="select-field calendar-filter__select"
          value={value}
          onChange={(event) => onChange(event.target.value as DetailFilter | "")}
        >
          <option value="">{t("calendar.filterAllDetails")}</option>
          <optgroup label={t("diary.symptoms")}>
            {SYMPTOMS.map((symptom) => (
              <option key={symptom} value={symptom}>
                {t(`diary.symptom.${symptom}`)}
              </option>
            ))}
          </optgroup>
          <optgroup label={t("diary.mood")}>
            {MOODS.map((mood) => (
              <option key={mood} value={mood}>
                {t(`diary.mood.${mood}`)}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      <span className="calendar-filter__status" aria-live="polite" aria-atomic="true">
        {matchCount !== null ? (
          <>
            {matchCount > 0 ? <AppIcon icon={Check} className="calendar-legend__details" /> : null}
            {t("calendar.filterMatches", { count: matchCount })}
          </>
        ) : null}
      </span>
    </div>
  );
}

function CalendarFeedback({ children, onPause }: { children: ReactNode; onPause: (paused: boolean) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    onPause(hovered || focused);
    return () => onPause(false);
  }, [hovered, focused, onPause]);
  return (
    <p
      className="supporting-note calendar__help"
      role="status"
      onPointerEnter={(event) => event.pointerType === "mouse" && setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => setFocused(event.currentTarget.contains(event.relatedTarget))}
    >
      {children}
    </p>
  );
}

function prefersReducedMotion() {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

const LEGEND_ITEMS = [
  { key: "logged", labelKey: "legend.period" },
  { key: "predicted", labelKey: "calendar.expectedBleeding" },
  { key: "fertile", labelKey: "legend.fertile" },
  { key: "ovulation", labelKey: "legend.ovulation" },
  { key: "cycle-day", labelKey: "legend.cycleDay" },
  { key: "details", labelKey: "diary.details" },
] as const satisfies readonly { key: string; labelKey: string }[];

const LEGEND_KEY = {
  "predicted-period": "predicted",
  fertile: "fertile",
  ovulation: "ovulation",
} as const;

// Only the markers actually on screen this month get a key entry; a legend
// for things that aren't there is noise. The per-day buttons announce their
// own marker to screen readers, so the visual legend is decorative here.
function CalendarLegend({ days, isFiltering }: { days: CalendarCell[]; isFiltering: boolean }) {
  const t = useT();
  const present = new Set<string | null>(
    days.map((day) => (day.isLogged ? "logged" : day.estimate && LEGEND_KEY[day.estimate])),
  );
  if (days.some((day) => day.cycleDay)) {
    present.add("cycle-day");
  }
  if (!isFiltering && days.some((day) => day.hasDetails)) present.add("details");
  const items = LEGEND_ITEMS.filter((item) => present.has(item.key));
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="calendar-legend" aria-hidden="true">
      {items.map((item) => (
        <span key={item.key} className="calendar-legend__item">
          {item.key === "details" ? (
            <AppIcon icon={NotebookPen} className="calendar-legend__details" />
          ) : item.key === "cycle-day" ? (
            <span className="calendar-legend__count">3</span>
          ) : (
            <span className={`calendar-legend__swatch calendar-legend__swatch--${item.key}`} />
          )}
          {t(item.labelKey)}
        </span>
      ))}
    </div>
  );
}
