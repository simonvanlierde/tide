import type { IsoDate } from "./types";

// Picked with `pnpm backtest`; its rates are in docs/backtest.md, "Missing-log stress test".
export const MISSED_LOG_BAND = { from: 1.7, to: 2.3 } as const;

/** Latest length over the median of up to six earlier ones; null with fewer than three earlier ones. */
export function missedLogRatio(lengths: readonly number[]): number | null {
  const earlier = lengths
    .slice(0, -1)
    .slice(-6)
    .sort((a, b) => a - b);
  const latest = lengths.at(-1);
  if (earlier.length < 3 || latest === undefined) {
    return null;
  }
  const middle =
    ((earlier[Math.floor((earlier.length - 1) / 2)] ?? 0) + (earlier[Math.floor(earlier.length / 2)] ?? 0)) / 2;
  return latest / middle;
}

/**
 * Starts of completed cycles whose length is within MISSED_LOG_BAND of the cycles before them, so
 * a period log may be missing. Cycles marked incomplete are neither flagged nor counted as earlier
 * ones. Display only: it never changes an estimate.
 */
export function getMissedLogStarts(history: readonly { start: IsoDate; length: number; incomplete: boolean }[]) {
  const lengths: number[] = [];
  const starts: IsoDate[] = [];
  for (const cycle of history) {
    if (cycle.incomplete) {
      continue;
    }
    lengths.push(cycle.length);
    const ratio = missedLogRatio(lengths);
    if (ratio !== null && MISSED_LOG_BAND.from <= ratio && ratio <= MISSED_LOG_BAND.to) {
      starts.push(cycle.start);
    }
  }
  return starts;
}
