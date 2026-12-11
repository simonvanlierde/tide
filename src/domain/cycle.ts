import { addDays, differenceInDays } from "../utils/date";
import { RANGE_HALF_WIDTH_DAYS } from "./rangeTable";
import type { CycleStats, CycleSummary, DayEstimate, Forecast, IsoDate } from "./types";

export const DEFAULT_CYCLE_LENGTH = 28;
export const DEFAULT_LUTEAL_LENGTH = 14;
// Expected-period run length, learned from past periods and clamped to ACOG's
// normal-menstruation band (2–7 days) so a single stray log can't stretch or
// shrink the prediction outside what's clinically typical. Default 4 (~median
// tracked bleed length) applies only before any period is logged.
export const DEFAULT_PERIOD_LENGTH = 4;
export const MIN_PERIOD_LENGTH = 2;
export const MAX_PERIOD_LENGTH = 7;
// Days without a logged (non-spotting) bleed after which the most recent period
// is treated as finished rather than possibly ongoing.
const MIN_DAYS_SINCE_BLEED = 5;
// Gaps shorter than this are missed logging days within one period, not a new
// cycle: real inter-cycle gaps are ~20+ days (cycle length minus period length).
// NOTE: we use a fixed 10-day floor; a genuinely short (<~11-day) cycle would merge
// into one run.
// TODO: Learn a per-user threshold from cycle history if that matters.
export const NEW_CYCLE_MIN_GAP_DAYS = 10;
// Cycle length is learned from recent history only — cycles drift over time
// (age, stress, meds), so a cycle from a year ago shouldn't count as much as
// last month's. Median over this window also resists a single anomalous cycle
// (illness, travel, a missed log) skewing the estimate the way a flat mean does.
export const RECENT_CYCLE_WINDOW = 6;
// Fertile window as day offsets from predicted ovulation. Biological base is
// −5..+1 (sperm survive ~5 days, egg ~1). We widen it by the spread of recent
// cycle lengths: ovulation timing is only as predictable as cycle length, so an
// irregular cycler gets a wider, honestly-hedged window and a regular one a
// tight one. Capped so a chaotic history can't smear fertility across the cycle.
export const FERTILE_WINDOW_START = -5;
export const FERTILE_WINDOW_END = 1;
const MAX_FERTILE_WIDENING = 5;
// A forecast this many days overdue with nothing logged is stale (the user
// stopped tracking): the summary drops it, and the reminder stops asking.
// NOTE: fixed grace; learn a per-user threshold from cycle history if needed.
export const OVERDUE_GRACE_DAYS = 10;

interface ForecastInput {
  today: IsoDate;
  /** Logged days that count toward predictions (spotting already left out). */
  periodDays: IsoDate[];
  /**
   * Estimate ovulation and the fertile window. Off, the forecast says nothing
   * that rests on an ovulation estimate: the phase is only menstrual or
   * between periods, and the timeline marks only the expected period.
   */
  fertility: boolean;
  incompleteCycleStarts?: IsoDate[];
}

// Logged days split into periods, oldest first: a gap of NEW_CYCLE_MIN_GAP_DAYS
// or more starts a new one.
function getPeriodRuns(periodDays: IsoDate[]) {
  const runs: { start: IsoDate; end: IsoDate }[] = [];
  for (const day of [...periodDays].sort()) {
    const last = runs.at(-1);
    if (last && differenceInDays(day, last.end) < NEW_CYCLE_MIN_GAP_DAYS) {
      last.end = day;
    } else {
      runs.push({ start: day, end: day });
    }
  }
  return runs;
}

export function getCycleStarts(periodDays: IsoDate[]) {
  return getPeriodRuns(periodDays).map((run) => run.start);
}

// Average length of past periods, in days, clamped to [MIN, MAX], over the
// finished runs. `periodDays` is expected spotting-filtered.
export function getAveragePeriodLength(periodDays: IsoDate[], today: IsoDate): number {
  return averagePeriodLength(finishedRuns(getPeriodRuns(periodDays), today));
}

// The newest run is dropped only while it might still be bleeding: fewer than
// MIN_DAYS_SINCE_BLEED days since its last logged day.
function finishedRuns<Run extends { end: IsoDate }>(runs: Run[], today: IsoDate): Run[] {
  const last = runs.at(-1);
  return last && differenceInDays(today, last.end) < MIN_DAYS_SINCE_BLEED ? runs.slice(0, -1) : runs;
}

function averagePeriodLength(finished: { start: IsoDate; end: IsoDate }[]): number {
  // The only period so far may still be bleeding: nothing learned yet.
  if (finished.length === 0) {
    return DEFAULT_PERIOD_LENGTH;
  }
  const totalLength = finished.reduce((sum, run) => sum + differenceInDays(run.end, run.start) + 1, 0);
  const average = Math.round(totalLength / finished.length);
  return Math.min(MAX_PERIOD_LENGTH, Math.max(MIN_PERIOD_LENGTH, average));
}

// Retrospective ovulation date for each *completed* cycle (one with a known
// following period start): ovulation sits ~14 luteal days before that next
// start. Anchoring on the logged next start makes this a better estimate than
// tiling the forward forecast backward, since luteal length is the stable part
// of the cycle. The last (in-progress) cycle has no next start yet, so it's
// left to the forward forecast.
export function getPastOvulationDates(periodDays: IsoDate[], incompleteCycleStarts: IsoDate[] = []): IsoDate[] {
  return getCycleHistory(periodDays, incompleteCycleStarts)
    .filter((cycle) => !cycle.incomplete)
    .map((cycle) => ovulationFor(cycle.start, cycle.end));
}

// DEFAULT_LUTEAL_LENGTH days before the next start, but never on or before the
// cycle's own start: a cycle shorter than 15 days moves it to the day after.
function ovulationFor(cycleStart: IsoDate, nextStart: IsoDate): IsoDate {
  const luteal = addDays(nextStart, -DEFAULT_LUTEAL_LENGTH);
  const earliest = addDays(cycleStart, 1);
  return luteal > earliest ? luteal : earliest;
}

/** Completed intervals, oldest first; end is the following period start (exclusive). */
export function getCycleHistory(periodDays: IsoDate[], incompleteCycleStarts: IsoDate[] = []) {
  return historyFrom(getCycleStarts(periodDays), incompleteCycleStarts);
}

function historyFrom(starts: IsoDate[], incompleteCycleStarts: IsoDate[] = []) {
  const incomplete = new Set(incompleteCycleStarts);
  return starts.slice(1).map((end, index) => {
    const start = starts[index] as IsoDate;
    return { start, end, length: differenceInDays(end, start), incomplete: incomplete.has(start) };
  });
}

export function getCompletedCycleLengths(periodDays: IsoDate[], incompleteCycleStarts: IsoDate[] = []) {
  return getCycleHistory(periodDays, incompleteCycleStarts)
    .filter((cycle) => !cycle.incomplete)
    .map((cycle) => cycle.length);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  if (sorted.length % 2 !== 0) {
    return upper;
  }
  return ((sorted[mid - 1] ?? upper) + upper) / 2;
}

function standardDeviation(values: number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

// Median of the last RECENT_CYCLE_WINDOW cycles: recent (windowed) and robust
// (median) in one step. Falls back to the 28-day default with no history.
function estimateCycleLength(recent: number[]): number {
  return recent.length > 0 ? Math.round(median(recent)) : DEFAULT_CYCLE_LENGTH;
}

// Fertile-window offsets from ovulation, widened by recent cycle-length spread.
// Needs >= 2 recent cycles to have a spread at all; below that, the biological
// base window stands. We floor (not round) the SD: sub-day jitter (SD < 1) is a
// regular cycler and must keep the tight biological window — only a full day of
// spread earns a day of widening. Rounding would smear regular cycles wider.
// `deviation` is the standard deviation of the recent cycles, null below two.
function getFertileWindow(deviation: number | null) {
  const spread = deviation === null ? 0 : Math.min(MAX_FERTILE_WIDENING, Math.floor(deviation));
  return {
    start: FERTILE_WINDOW_START - spread,
    end: FERTILE_WINDOW_END + spread,
  };
}

// The documented phase of `today`: menstrual on a logged period day, ovulation
// within a day of the estimate (docs/predictions.md), else follicular or luteal.
export function getPhaseLabel(today: IsoDate, periodDays: IsoDate[], ovulationDate: IsoDate | null) {
  if (periodDays.includes(today)) {
    return "menstrual" as const;
  }

  if (ovulationDate === null) {
    return "between" as const;
  }

  const ovulationOffset = differenceInDays(today, ovulationDate);

  if (Math.abs(ovulationOffset) <= 1) {
    return "ovulation" as const;
  }

  if (ovulationOffset > 1) {
    return "luteal" as const;
  }

  return "follicular" as const;
}

function isWithinFertileWindow(today: IsoDate, ovulationDate: IsoDate | null, window: { start: number; end: number }) {
  if (ovulationDate === null) {
    return false;
  }
  const ovulationOffset = differenceInDays(today, ovulationDate);
  return ovulationOffset >= window.start && ovulationOffset <= window.end;
}

const INSUFFICIENT_SUMMARY: CycleSummary = {
  cycleDay: null,
  phaseLabel: "unknown",
  fertile: false,
  ovulationDate: null,
  nextPeriod: { date: null, daysUntil: null },
  cycleLength: DEFAULT_CYCLE_LENGTH,
  periodLength: DEFAULT_PERIOD_LENGTH,
  fertileWindow: { start: FERTILE_WINDOW_START, end: FERTILE_WINDOW_END },
  estimateMode: "insufficient",
};

// The summary for today and the timeline it implies, in one pass. Every screen
// reads the timeline through dayInfo, so the dial and the calendar can't place
// a cycle day or an estimate differently.
export function forecast(input: ForecastInput): Forecast {
  // A future-dated day (possible via import, or a clock that moved backwards)
  // would otherwise become the "last cycle start" and blow up every estimate.
  const periodDays = input.periodDays.filter((day) => day <= input.today);
  const runs = getPeriodRuns(periodDays);
  const cycleStarts = runs.map((run) => run.start);
  const lastCycleStart = cycleStarts.at(-1);
  const completed = historyFrom(cycleStarts, input.incompleteCycleStarts).filter((cycle) => !cycle.incomplete);
  const completedCycleLengths = completed.map((cycle) => cycle.length);
  const recent = completedCycleLengths.slice(-RECENT_CYCLE_WINDOW);
  const deviation = recent.length >= 2 ? standardDeviation(recent) : null;
  const finished = finishedRuns(runs, input.today);
  const stats = cycleStats(completedCycleLengths.length, finished.length, recent, deviation);
  const pastOvulationDates = input.fertility ? completed.map((cycle) => ovulationFor(cycle.start, cycle.end)) : [];

  if (!lastCycleStart) {
    return withTimeline(INSUFFICIENT_SUMMARY, stats, null, null, [], cycleStarts.length);
  }

  const cycleLength = estimateCycleLength(recent);
  const fertileWindow = getFertileWindow(deviation);
  const cycleDay = Math.max(1, differenceInDays(input.today, lastCycleStart) + 1);
  const nextPeriodDate = addDays(lastCycleStart, cycleLength);
  const ovulationDate = input.fertility ? ovulationFor(lastCycleStart, nextPeriodDate) : null;
  const periodLength = averagePeriodLength(finished);

  // Long past the due date with nothing logged, the forecast is stale. The
  // learned lengths are kept so the insights view still has history, and past
  // cycles keep their fertile windows.
  if (differenceInDays(input.today, nextPeriodDate) > OVERDUE_GRACE_DAYS) {
    return withTimeline(
      { ...INSUFFICIENT_SUMMARY, cycleLength, periodLength, fertileWindow },
      stats,
      null,
      null,
      pastOvulationDates,
      cycleStarts.length,
    );
  }

  return withTimeline(
    {
      cycleDay,
      phaseLabel: getPhaseLabel(input.today, periodDays, ovulationDate),
      fertile: isWithinFertileWindow(input.today, ovulationDate, fertileWindow),
      ovulationDate,
      fertileWindow,
      nextPeriod: {
        date: nextPeriodDate,
        daysUntil: differenceInDays(nextPeriodDate, input.today),
      },
      cycleLength,
      periodLength,
      estimateMode: completedCycleLengths.length > 0 ? "learned" : "fallback",
    },
    stats,
    lastCycleStart,
    // The current cycle runs up to the day before the next expected period;
    // once that is overdue, it is simply running long, through today.
    input.today >= nextPeriodDate ? input.today : addDays(nextPeriodDate, -1),
    ovulationDate === null ? pastOvulationDates : [...pastOvulationDates, ovulationDate],
    cycleStarts.length,
  );
}

function withTimeline(
  summary: CycleSummary,
  stats: CycleStats,
  cycleStart: IsoDate | null,
  cycleEnd: IsoDate | null,
  // Oldest first.
  ovulationDates: IsoDate[],
  cycleNumber: number,
): Forecast {
  const { cycleLength, periodLength, fertileWindow } = summary;
  const nextPeriod = summary.nextPeriod.date;

  return {
    ...summary,
    cycleNumber,
    cycleStart,
    cycleEnd,
    stats,
    dayInfo(date) {
      let estimate: DayEstimate | null = null;
      // The expected period repeats every cycleLength days from the next one
      // onward, so the forecast runs on indefinitely. periodLength (at most
      // MAX_PERIOD_LENGTH) is always shorter than a cycle, so runs never overlap.
      if (
        nextPeriod !== null &&
        date >= nextPeriod &&
        differenceInDays(date, nextPeriod) % cycleLength < periodLength
      ) {
        estimate = "predicted-period";
      } else {
        // NOTE: fertile and ovulation estimates stop after the current cycle on
        // purpose; only the predicted period repeats indefinitely.
        // Latest window first, so where two overlap the later one wins, and
        // the windows that ended before this date are never visited.
        for (let index = ovulationDates.length - 1; index >= 0; index--) {
          const ovulation = ovulationDates[index] as IsoDate;
          const offset = differenceInDays(date, ovulation);
          if (offset > fertileWindow.end) {
            break;
          }
          if (offset >= fertileWindow.start) {
            estimate = offset === 0 ? "ovulation" : "fertile";
            break;
          }
        }
      }
      const inCycle = cycleStart !== null && cycleEnd !== null && date >= cycleStart && date <= cycleEnd;
      return {
        cycleDay: inCycle ? differenceInDays(date, cycleStart) + 1 : null,
        estimate,
      };
    },
  };
}

// Extra numbers behind the estimate, for the insights view: how many completed
// cycles it's learned from, and how much recent cycles vary (standard
// deviation, null until two cycles exist).
function cycleStats(
  cyclesTracked: number,
  periodsTracked: number,
  recent: number[],
  deviation: number | null,
): CycleStats {
  return {
    cyclesTracked,
    periodsTracked,
    recentCycleLengths: recent,
    variabilityDays: deviation === null ? null : Math.round(deviation * 10) / 10,
  };
}

/** The numbers behind the next-period forecast, for "How was this worked out?". */
export interface ForecastExplanation {
  /** The cycle lengths the median is taken over, oldest first; empty on the default. */
  cycleLengths: number[];
  /** Their median before rounding; null when the default stands in. */
  median: number | null;
  cycleLength: number;
  lastStart: IsoDate;
  nextPeriod: IsoDate;
  /** Standard deviation of those lengths; null below two cycles. */
  spreadDays: number | null;
  /**
   * The 80% range: next period ± `days`, the larger of the unrounded spread rounded up and
   * `tableDays`, the RANGE_HALF_WIDTH_DAYS row for the completed cycles behind the estimate.
   */
  range: { from: IsoDate; to: IsoDate; days: number; tableDays: number };
  /** Only with fertility estimates on. */
  fertility: {
    ovulation: IsoDate;
    lutealDays: number;
    from: IsoDate;
    to: IsoDate;
    daysBefore: number;
    daysAfter: number;
    /** Days added on each side of the base window for irregular cycles. */
    widening: number;
  } | null;
}

// Null without a live forecast: nothing has been worked out to explain.
export function explainForecast(f: Forecast): ForecastExplanation | null {
  if (f.cycleStart === null || f.nextPeriod.date === null) {
    return null;
  }
  const lengths = f.stats.recentCycleLengths;
  const spread = f.stats.variabilityDays;
  const tableDays = RANGE_HALF_WIDTH_DAYS.findLast((row) => row.minCycles <= f.stats.cyclesTracked)?.days ?? 0;
  // The 1e-9 keeps float noise in an exact spread (4.0000000001) from adding a day.
  const days = Math.max(lengths.length >= 2 ? Math.ceil(standardDeviation(lengths) - 1e-9) : 0, tableDays);
  const ovulation = f.ovulationDate;
  return {
    cycleLengths: lengths,
    median: lengths.length > 0 ? median(lengths) : null,
    cycleLength: f.cycleLength,
    lastStart: f.cycleStart,
    nextPeriod: f.nextPeriod.date,
    spreadDays: spread,
    range: { from: addDays(f.nextPeriod.date, -days), to: addDays(f.nextPeriod.date, days), days, tableDays },
    fertility:
      ovulation === null
        ? null
        : {
            ovulation,
            lutealDays: DEFAULT_LUTEAL_LENGTH,
            from: addDays(ovulation, f.fertileWindow.start),
            to: addDays(ovulation, f.fertileWindow.end),
            daysBefore: -f.fertileWindow.start,
            daysAfter: f.fertileWindow.end,
            widening: f.fertileWindow.end - FERTILE_WINDOW_END,
          },
  };
}

/** One expected cycle ahead: its period start and the fertile window before it. */
export interface ExpectedCycle {
  /** Count of cycle starts since the first logged one, 1-based: stable across exports. */
  number: number;
  periodStart: IsoDate;
  fertileFrom: IsoDate;
  fertileTo: IsoDate;
}

// The next `count` expected period starts from today on. An overdue start is
// skipped: it is already late, so a calendar entry for it says nothing new.
export function getExpectedCycles(f: Forecast, today: IsoDate, count: number): ExpectedCycle[] {
  const next = f.nextPeriod.date;
  if (next === null) {
    return [];
  }
  const cycles: ExpectedCycle[] = [];
  for (let step = 0; cycles.length < count; step++) {
    const periodStart = addDays(next, step * f.cycleLength);
    if (periodStart < today) {
      continue;
    }
    const ovulation = ovulationFor(addDays(periodStart, -f.cycleLength), periodStart);
    cycles.push({
      number: f.cycleNumber + 1 + step,
      periodStart,
      fertileFrom: addDays(ovulation, f.fertileWindow.start),
      fertileTo: addDays(ovulation, f.fertileWindow.end),
    });
  }
  return cycles;
}
