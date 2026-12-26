// Score candidate 80% ranges against the app's current range on the backtest cohort and the
// sparse stress set. A candidate leaves the point estimate alone and returns only a range:
// `(record) => ({ lo, hi })`, in whole days after the last period start, both ends included.
// A record holds `predicted` (days after that start), the current range as `lo`/`hi`, `history` (completed cycles behind the estimate), `irregular` (recent SD >= 5 d),
// `previousLength` and the explainer's `spreadDays` and `tableDays`. The outcome is withheld.
//
// Usage: node scripts/rangeBenchmark.mjs [--holdout] [candidate.mjs ...]
// Each candidate module default-exports its range function; it cannot import this file, which
// is still running when it loads the module. Candidates are tuned on the
// development split only; --holdout scores the holdout instead, once, after the candidate's
// parameters are frozen and committed. That is the holdout's second use (the first scored the
// current range in docs/backtest.md).
import check from "node:assert/strict";
import { basename, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { runnerImport } from "vite";
import { RANGE_HALF_WIDTH_DAYS } from "../src/domain/rangeTable.ts";
import { isHoldout, loadStretches, SPLIT_SIZES } from "./backtestData.mjs";
import { historyStrata } from "./rangeScoring.mjs";
import { evaluate, generateCases, summarize } from "./sparseHistory.mjs";

const DAY = 86_400_000;
const difference = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / DAY);
const median = (sorted) => (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;

export const current = (record) => ({ lo: record.lo, hi: record.hi });

// The development records, unless the caller asks for the holdout by name.
export const pickSplit = (records, { holdout = false } = {}) => records.filter((r) => r.holdout === holdout);

// The candidate's range for each record, checked to be whole days around the unchanged point.
function rangesOf(records, rangeOf) {
  return records.map((record) => {
    // A copy without the outcome: a candidate can neither read it nor move the point estimate.
    const { actual, ...visible } = record;
    const { lo, hi } = rangeOf(visible);
    check(
      Number.isInteger(lo) && Number.isInteger(hi) && lo <= record.predicted && record.predicted <= hi,
      `range [${lo}, ${hi}] must be whole days around the estimate (${record.predicted})`,
    );
    const contains = lo <= actual && actual <= hi;
    return {
      width: hi - lo + 1,
      contains,
      missOutside: !contains && Math.abs(actual - record.predicted) > 7,
    };
  });
}

export function scoreRange(records, rangeOf) {
  const ranges = rangesOf(records, rangeOf);
  const n = ranges.length;
  const widths = ranges.map((range) => range.width).sort((a, b) => a - b);
  return {
    n,
    coverage: n ? ranges.filter((range) => range.contains).length / n : null,
    meanWidth: n ? widths.reduce((sum, width) => sum + width, 0) / n : null,
    medianWidth: n ? median(widths) : null,
    missesOver7Outside: ranges.filter((range) => range.missOutside).length,
  };
}

// Positive errors are late: the period came after the predicted date.
export function pointMetrics(records) {
  const signed = records.map((record) => record.actual - record.predicted);
  const absolute = signed.map(Math.abs).sort((a, b) => a - b);
  const share = (test) => signed.filter(test).length / signed.length;
  return {
    n: signed.length,
    mae: absolute.reduce((sum, error) => sum + error, 0) / signed.length,
    medianAe: median(absolute),
    within2: share((error) => Math.abs(error) <= 2),
    within3: share((error) => Math.abs(error) <= 3),
    late7: share((error) => error > 7),
    early7: share((error) => error < -7),
  };
}

// Park-Miller generator, so a rerun gives the same resamples. The seed must be 1 to 2^31 - 2.
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

// Participant-cluster bootstrap of (candidate - current): each resample draws participants
// with replacement and keeps all of their records, so one woman's cycles stay together.
// Returns nearest-rank 95% intervals for coverage (a proportion), mean width (days) and the
// count of misses over 7 days outside the range.
export function bootstrapDifference(records, candidate, { resamples = 2000, seed = 20261226 } = {}) {
  const cur = rangesOf(records, current);
  const cand = rangesOf(records, candidate);
  const byParticipant = new Map();
  records.forEach((record, index) => {
    const sums = byParticipant.get(record.id) ?? { n: 0, covered: 0, width: 0, misses: 0 };
    sums.n += 1;
    sums.covered += cand[index].contains - cur[index].contains;
    sums.width += cand[index].width - cur[index].width;
    sums.misses += cand[index].missOutside - cur[index].missOutside;
    byParticipant.set(record.id, sums);
  });
  const clusters = [...byParticipant.values()];
  const random = seeded(seed);
  const draws = { coverage: [], meanWidth: [], missesOver7Outside: [] };
  for (let r = 0; r < resamples; r++) {
    let n = 0;
    let covered = 0;
    let width = 0;
    let misses = 0;
    for (let i = 0; i < clusters.length; i++) {
      const sums = clusters[Math.floor(random() * clusters.length)];
      n += sums.n;
      covered += sums.covered;
      width += sums.width;
      misses += sums.misses;
    }
    draws.coverage.push(covered / n);
    draws.meanWidth.push(width / n);
    draws.missesOver7Outside.push(misses);
  }
  const interval = (values) => {
    const sorted = values.sort((a, b) => a - b);
    return [sorted[Math.ceil(0.025 * sorted.length) - 1], sorted[Math.ceil(0.975 * sorted.length) - 1]];
  };
  return Object.fromEntries(Object.entries(draws).map(([metric, values]) => [metric, interval(values)]));
}

// One benchmark record per forecast with a range, in days after the last logged period start.
function toRecord(cycle, { id, today, periodDays, target }) {
  const summary = cycle.forecast({ today, periodDays, fertility: false });
  const explanation = cycle.explainForecast(summary);
  if (explanation === null) {
    return null;
  }
  const start = explanation.lastStart;
  const history = cycle.getCompletedCycleLengths(periodDays);
  return {
    id,
    history: history.length,
    irregular: (summary.stats.variabilityDays ?? 0) >= 5,
    previousLength: history.at(-1) ?? null,
    spreadDays: explanation.spreadDays,
    tableDays: explanation.range.tableDays,
    predicted: difference(explanation.nextPeriod, start),
    actual: difference(target, start),
    lo: difference(explanation.range.from, start),
    hi: difference(explanation.range.to, start),
  };
}

const STRATA = [
  ["all", () => true],
  ...historyStrata(RANGE_HALF_WIDTH_DAYS).map(({ label, include }) => [`${label} prior cycles`, include]),
  ["recent SD >= 5 days", (r) => r.irregular],
  ["previous cycle < 25 days", (r) => r.previousLength !== null && r.previousLength < 25],
  ["previous cycle > 35 days", (r) => r.previousLength !== null && r.previousLength > 35],
];

const pct = (value) => `${(value * 100).toFixed(1)}%`;
const formatRange = (s) =>
  `coverage ${pct(s.coverage)}, width mean ${s.meanWidth.toFixed(1)} d, median ${s.medianWidth} d, misses >7 d outside ${s.missesOver7Outside}`;
const formatInterval = ([lo, hi], scale, digits) =>
  `[${(lo * scale).toFixed(digits)}, ${(hi * scale).toFixed(digits)}]`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const holdout = args.includes("--holdout");
  const paths = args.filter((arg) => arg !== "--holdout");
  check(
    paths.every((path) => !path.startsWith("-")),
    "usage: node scripts/rangeBenchmark.mjs [--holdout] [candidate.mjs ...]",
  );
  const candidates = await Promise.all(
    paths.map(async (path) => {
      const module = await import(pathToFileURL(resolve(path)).href);
      check(typeof module.default === "function", `${path} must default-export (record) => ({ lo, hi })`);
      return [basename(path, ".mjs"), module.default];
    }),
  );

  const { module: cycle } = await runnerImport("/src/domain/cycle.ts", { configFile: false });
  const all = [];
  for (const stretch of await loadStretches()) {
    for (let k = 0; k < stretch.length; k++) {
      const { id, start, length } = stretch[k];
      if (length === null) {
        continue; // conception cycle: no next period to predict
      }
      const target = new Date(Date.parse(start) + length * DAY).toISOString().slice(0, 10);
      const periodDays = stretch.slice(0, k + 1).map((c) => c.start);
      const record = toRecord(cycle, { id, today: start, periodDays, target });
      check(record !== null && record.history === k, "every backtest prediction must have a range");
      all.push({ ...record, holdout: isHoldout(id) });
    }
  }
  check(
    pickSplit(all).length === SPLIT_SIZES.development &&
      pickSplit(all, { holdout: true }).length === SPLIT_SIZES.holdout,
    "participant split changed",
  );
  const records = pickSplit(all, { holdout });

  console.log(
    holdout
      ? `HOLDOUT split (n=${records.length}): second use, score once with frozen, committed parameters`
      : `Development split (n=${records.length}); the holdout is not scored without --holdout`,
  );
  console.log("Bootstrap: 2,000 resamples of participants, fixed seed; 95% CI of candidate - current");
  for (const [label, include] of STRATA) {
    const rows = records.filter(include);
    if (rows.length === 0) {
      continue;
    }
    const p = pointMetrics(rows);
    console.log(`\n${label} (n=${p.n})`);
    console.log(
      `  point (all candidates): MAE ${p.mae.toFixed(2)} d, median AE ${p.medianAe} d, within ±2 d ${pct(p.within2)}, within ±3 d ${pct(p.within3)}, >7 d late ${pct(p.late7)}, >7 d early ${pct(p.early7)}`,
    );
    console.log(`  ${"current".padEnd(16)} ${formatRange(scoreRange(rows, current))}`);
    for (const [name, candidate] of candidates) {
      const ci = bootstrapDifference(rows, candidate);
      console.log(`  ${name.padEnd(16)} ${formatRange(scoreRange(rows, candidate))}`);
      console.log(
        `    difference CI: coverage ${formatInterval(ci.coverage, 100, 1)} points, mean width ${formatInterval(ci.meanWidth, 1, 2)} d, misses >7 d outside ${formatInterval(ci.missesOver7Outside, 1, 0)}`,
      );
    }
  }

  // Sparse stress set: the same cases as `pnpm validate:sparse`, scored per scenario.
  const cases = generateCases();
  const sparse = cases.map((row) => ({
    scenario: row.scenario,
    record: toRecord(cycle, row),
  }));
  // Wiring check: the current range scored here matches the stress test's own summary.
  const { overall } = await evaluate(cases);
  const ranged = sparse.flatMap((row) => (row.record ? [row.record] : []));
  const mine = summarize(
    rangesOf(ranged, current).map((range) => ({ error: 0, range: { contains: range.contains, width: range.width } })),
  );
  check(
    mine.ranges === overall.ranges &&
      mine.coverage === overall.coverage &&
      mine.meanInclusiveWidthDays === overall.meanInclusiveWidthDays,
    "sparse ranges differ from scripts/sparseHistory.mjs",
  );
  console.log(`\nSparse stress set (synthetic, ${ranged.length} of ${cases.length} cases show a range)`);
  for (const scenario of [...new Set(sparse.map((row) => row.scenario))]) {
    const rows = sparse.filter((row) => row.scenario === scenario && row.record).map((row) => row.record);
    console.log(`  ${scenario} (n=${rows.length})`);
    for (const [name, rangeOf] of [["current", current], ...candidates]) {
      console.log(`    ${name.padEnd(16)} ${formatRange(scoreRange(rows, rangeOf))}`);
    }
  }
}
