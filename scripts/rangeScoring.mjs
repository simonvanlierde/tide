// Pure scoring helpers for scripts/backtestPredictor.mjs and scripts/rangeBenchmark.mjs, kept
// apart so tests can import them without downloading the dataset.

// Nearest-rank 90th percentile of absolute errors, and the share over 7 days.
export function errorTails(errors) {
  const sorted = errors.map(Math.abs).sort((a, b) => a - b);
  return {
    p90: sorted[Math.ceil(sorted.length * 0.9) - 1],
    over7: sorted.filter((error) => error > 7).length / sorted.length,
  };
}

// Coverage and mean inclusive width over rows with a displayed range; rows without one
// are left out of the denominator, not counted as misses.
export function rangeCoverage(rows) {
  const ranges = rows.map((row) => row.range).filter((range) => range !== null);
  return {
    count: ranges.length,
    coverage: ranges.length ? ranges.filter((range) => range.contains).length / ranges.length : null,
    width: ranges.length ? ranges.reduce((sum, range) => sum + range.width, 0) / ranges.length : null,
  };
}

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

// One label and record filter per table row, by the record's `history` (completed cycles).
export function historyStrata(table) {
  return table.map((row, index) => {
    const next = table[index + 1];
    return {
      label: next
        ? next.minCycles - row.minCycles === 1
          ? `${row.minCycles}`
          : `${row.minCycles}-${next.minCycles - 1}`
        : `${row.minCycles}+`,
      include: (record) => stratumIndex(table, record.history) === index,
    };
  });
}
