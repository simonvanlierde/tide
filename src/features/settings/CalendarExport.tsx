import { Bell, CalendarPlus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { explainForecast, getExpectedCycles } from "../../domain/cycle";
import type { IsoDate } from "../../domain/types";
import { selectForecast } from "../../state/core";
import { useAppState, useAppStateActions, useForecast, useLocale, useT } from "../../state/provider";
import { AppIcon } from "../../ui/icons";
import { formatLongDate } from "../../utils/date";

/** How many expected periods a calendar file can hold; the first is the default. */
const CALENDAR_COUNTS = [3, 6, 12] as const;

interface CalendarExportProps {
  today: IsoDate;
  onDone: (status: { kind: "calendar"; periods: number; fertile: boolean; shared: boolean }) => void;
  onError: (text: string) => void;
  /** The status or error the last export left, shown under the options. */
  feedback: ReactNode;
}

export function CalendarExport({ today, onDone, onError, feedback }: CalendarExportProps) {
  const state = useAppState();
  const actions = useAppStateActions();
  const t = useT();
  const locale = useLocale();
  const [fertile, setFertile] = useState(false);
  // In memory only: Tide stores nothing beyond your data and settings.
  const [count, setCount] = useState<number>(CALENDAR_COUNTS[0]);
  const [reminder, setReminder] = useState(false);
  const showFertility = state.settings.showFertility === true;
  const canExport = useForecast(today).nextPeriod.date !== null;
  // Loaded on mount, not on the tap: Safari lets share() use the tap only if
  // nothing slow is awaited first. A failed load is reported on the tap, which retries it.
  const [calendarFile] = useState(() => {
    const chunk = import("../../data/calendarFile");
    chunk.catch(() => undefined);
    return chunk;
  });

  async function handleExport() {
    try {
      const { saveCalendar } = await calendarFile.catch(() => import("../../data/calendarFile"));
      const current = actions.syncState();
      if (current.recoveryRequired) return;
      const forecast = selectForecast(current.state, today);
      const expectedCycles = getExpectedCycles(forecast, today, count);
      if (expectedCycles.length === 0) return;
      const { calendarId: savedId } = current.state.settings;
      const calendarId = savedId ?? crypto.randomUUID();
      if (savedId === null) actions.setSetting("calendarId", calendarId);
      const includeFertile = current.state.settings.showFertility === true && fertile;
      const outcome = await saveCalendar(expectedCycles, {
        today,
        fertility: includeFertile,
        alarm: reminder,
        rangeDays: explainForecast(forecast)?.range.days ?? 0,
        words: {
          period: t("legend.expected"),
          estimate: (day) => t("settings.calendarEstimate", { date: formatLongDate(day, locale) }),
          fertile: t("legend.fertileWindow"),
          disclaimer: t("settings.fertilityDisclaimer"),
        },
        now: new Date(),
        calendarId,
      });
      if (outcome === "cancelled") return;
      onDone({
        kind: "calendar",
        periods: expectedCycles.length,
        fertile: includeFertile,
        shared: outcome === "shared",
      });
    } catch {
      onError(t("settings.calendarError"));
    }
  }

  if (!canExport) return null;
  return (
    <div className="data-group">
      <button type="button" className="secondary-action" aria-describedby="calendar-help" onClick={handleExport}>
        <span className="button-label">
          <AppIcon icon={CalendarPlus} className="button-icon" />
          <span>{t("settings.exportCalendar")}</span>
        </span>
      </button>
      <p id="calendar-help" className="supporting-note">
        {t("settings.calendarHelp")}
      </p>
      {/* The options sit right under the button and its note, so they read as part of it. */}
      <div className="calendar-export__options">
        {/* The swatches are the calendar legend's own, so each row shows
            what it adds to the calendar app. */}
        {/* biome-ignore lint/a11y/useSemanticElements: a labelled div group, as in ThemeSection; <fieldset> brings unwanted default styling. */}
        <div className="settings-row calendar-export__row" role="group" aria-labelledby="calendar-periods">
          <span className="settings-label calendar-export__label">
            <i className="calendar-legend__swatch calendar-legend__swatch--predicted" aria-hidden="true" />
            <span id="calendar-periods">{t("settings.calendarPeriods")}</span>
          </span>
          <div className="segmented segmented--count">
            {CALENDAR_COUNTS.map((option) => (
              <button
                key={option}
                type="button"
                className={count === option ? "segmented__option is-active" : "segmented__option"}
                aria-pressed={count === option}
                onClick={() => setCount(option)}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row settings-row--switch calendar-export__row">
          <span className="settings-label calendar-export__label">
            <AppIcon icon={Bell} className="calendar-legend__swatch" />
            <span id="calendar-reminder">{t("settings.calendarReminder")}</span>
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={reminder}
            aria-labelledby="calendar-reminder"
            className="switch"
            onClick={() => setReminder(!reminder)}
          />
        </div>
        {showFertility ? (
          <div className="settings-row settings-row--switch calendar-export__row">
            <span className="settings-label calendar-export__label">
              <i className="calendar-legend__swatch calendar-legend__swatch--fertile" aria-hidden="true" />
              <span id="calendar-fertile">{t("settings.calendarFertility")}</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={fertile}
              aria-labelledby="calendar-fertile"
              className="switch"
              onClick={() => setFertile(!fertile)}
            />
          </div>
        ) : null}
      </div>
      {feedback}
    </div>
  );
}
