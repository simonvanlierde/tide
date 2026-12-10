// Pure scoring helpers for scripts/backtestPredictor.mjs, kept apart so tests can import them
// without downloading the dataset.

// Split-conformal half-width: the ceil((n + 1) * level)-th smallest absolute error.
export function conformalHalfWidth(errors, level) {
  if (errors.length === 0) {
    throw new Error("no errors to fit");
  }
  const sorted = errors.map(Math.abs).sort((a, b) => a - b);
  return sorted[Math.min(sorted.length, Math.ceil((sorted.length + 1) * level)) - 1];
}

// Index of the last row whose minCycles the completed-cycle count reaches.
export function stratumIndex(table, completedCycles) {
  return table.findLastIndex((row) => row.minCycles <= completedCycles);
}

// Latest interval over the median of up to six earlier ones; null with fewer than three.
export function missedLogRatio(lengths) {
  const earlier = lengths
    .slice(0, -1)
    .slice(-6)
    .sort((a, b) => a - b);
  if (earlier.length < 3) {
    return null;
  }
  const middle = (earlier[Math.floor((earlier.length - 1) / 2)] + earlier[Math.floor(earlier.length / 2)]) / 2;
  return lengths.at(-1) / middle;
}
