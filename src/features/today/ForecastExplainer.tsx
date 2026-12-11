import type { ForecastExplanation } from "../../domain/cycle";
import type { IsoDate } from "../../domain/types";
import { useLocale, useT } from "../../state/provider";
import { formatShortDate } from "../../utils/date";
import { REPOSITORY_URL } from "../settings/config";
import { explainTranslators } from "./explainMessages";

const BACKTEST_URL = `${REPOSITORY_URL}/blob/main/docs/backtest.md#calibrated-ranges`;

interface ForecastExplainerProps {
  explanation: ForecastExplanation;
}

// The actual inputs behind the next-period date, step by step, as a section of
// the Cycle insights sheet. Every number comes from explainForecast; this only
// words them. Its own chunk, so the words stay out of the main bundle.
export function ForecastExplainer({ explanation: e }: ForecastExplainerProps) {
  const t = useT();
  const locale = useLocale();
  const date = (day: IsoDate) => formatShortDate(day, locale);
  const num = (n: number) => n.toLocaleString(locale);
  const i18n = explainTranslators[locale];
  const x = (key: string, vars: Record<string, string | number> = {}) =>
    // A date abbreviated with a dot ("Apr." in German) can end a sentence.
    i18n._(key, vars).replaceAll("..", ".");

  const f = e.fertility;

  return (
    // The disclosure's summary is the visible title; the label keeps the region named.
    <section className="insights__sums" aria-label={t("today.howWorkedOut")}>
      <ol className="insights__how-list">
        {e.median === null ? (
          <li>{x("explain.fallback", { cycle: e.cycleLength })}</li>
        ) : (
          <>
            <li>{x("explain.cycles", { list: e.cycleLengths.join(", ") })}</li>
            <li>
              {e.median === e.cycleLength
                ? x("explain.median", { cycle: e.cycleLength })
                : x("explain.medianRounded", {
                    median: num(e.median),
                    cycle: e.cycleLength,
                  })}
            </li>
          </>
        )}
        <li>
          {x("explain.next", {
            start: date(e.lastStart),
            cycle: e.cycleLength,
            date: date(e.nextPeriod),
          })}
        </li>
        <li>
          {x("explain.range", { from: date(e.range.from), to: date(e.range.to), days: e.range.days })}{" "}
          {x("explain.rangeFit", { table: e.range.tableDays })}
          {e.range.days > e.range.tableDays ? ` ${x("explain.rangeSpread", { spread: num(e.spreadDays ?? 0) })}` : null}{" "}
          <a href={BACKTEST_URL} target="_blank" rel="noreferrer" hrefLang="en">
            {x("explain.rangeLink")}
          </a>
        </li>
        {f ? (
          <>
            <li>
              {x("explain.ovulation", {
                luteal: f.lutealDays,
                date: date(f.ovulation),
              })}
            </li>
            <li>
              {x("explain.fertile", {
                before: f.daysBefore,
                after: f.daysAfter,
                from: date(f.from),
                to: date(f.to),
              })}
              {f.widening > 0 ? ` ${x("explain.widened", { n: f.widening })}` : null} {t("today.notBirthControl")}
            </li>
          </>
        ) : null}
      </ol>
    </section>
  );
}
