// Backtest the next-period prediction against real cycle histories.
// Downloads the Utah Creighton Model dataset (CC BY-NC 3.0, not committed),
// checks its hash, then walks each woman's cycles forward through the app's own
// forecast. Results and limits: docs/backtest.md.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { runnerImport } from "vite";
import { MISSED_LOG_BAND, missedLogRatio } from "../src/domain/missedLog.ts";
import { RANGE_HALF_WIDTH_DAYS } from "../src/domain/rangeTable.ts";
import { conformalHalfWidth, stratumIndex } from "./rangeScoring.mjs";

const DATA_URL = "https://hive.utah.edu/records/3zhb1-48n69/files/CrMcyclelength_share.csv?download=1";
const DATA_SHA256 =
  // biome-ignore lint/security/noSecrets: a file checksum, not a secret
  "ad67a3eed731a038d6502a1eb42a9dcddf8f6c69a607a61b85f3798198043dac";
const BOM = /^\uFEFF/;
const LINE_BREAK = /\r?\n/;
const CACHE = new URL("../.cache/backtest/CrMcyclelength_share.csv", import.meta.url);

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function loadCsv() {
  let bytes;
  try {
    bytes = await readFile(CACHE);
  } catch {
    const response = await fetch(DATA_URL);
    if (!response.ok) {
      throw new Error(`download failed: HTTP ${response.status}`);
    }
    bytes = Buffer.from(await response.arrayBuffer());
    await mkdir(new URL(".", CACHE), { recursive: true });
    await writeFile(CACHE, bytes);
  }
  const hash = createHash("sha256").update(bytes).digest("hex");
  check(hash === DATA_SHA256, `dataset hash mismatch, delete ${CACHE.pathname}`);
  return bytes.toString("utf8").replace(BOM, "");
}

// Dates are m/d/yy; the cohorts span 1990-2013, so yy < 50 is 20yy.
function toIso(value) {
  const [month, day, year] = value.split("/").map(Number);
  const fullYear = year < 50 ? 2000 + year : 1900 + year;
  return `${fullYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// One array of cycles per unbroken stretch of a woman's record. The file skips
// cycle numbers in places (186 gaps); a gap would read as one very long cycle,
// so each stretch is backtested as its own history.
function parseStretches(csv) {
  const stretches = [];
  let previous;
  for (const line of csv.trim().split(LINE_BREAK).slice(1)) {
    const [id, , number, start, , length] = line.split(",");
    const cycle = {
      id,
      number: Number(number),
      start: toIso(start),
      length: length ? Number(length) : null,
    };
    if (previous?.id !== id || cycle.number !== previous.number + 1) {
      stretches.push([]);
    }
    stretches.at(-1).push(cycle);
    previous = cycle;
  }
  return stretches;
}

const { module: cycle } = await runnerImport("/src/domain/cycle.ts", {
  configFile: false,
});
const { module: date } = await runnerImport("/src/utils/date.ts", {
  configFile: false,
});
const { forecast, explainForecast, getCompletedCycleLengths, DEFAULT_CYCLE_LENGTH } = cycle;
const { addDays, differenceInDays } = date;

const stretches = parseStretches(await loadCsv());
const women = new Set(stretches.map((s) => s[0].id)).size;
check(women === 581 && stretches.flat().length === 3324, "unexpected row count");

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 0) return DEFAULT_CYCLE_LENGTH;
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

function mean(values) {
  return values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : DEFAULT_CYCLE_LENGTH;
}

// median6 is the app's current rule. The tide === median6 check below pins the
// docs/backtest.md result to it: the script stops once the predictor changes.
// Every estimator receives only earlier completed cycles.
const estimators = {
  median6: (history) => median(history.slice(-6)),
  median3: (history) => median(history.slice(-3)),
  median12: (history) => median(history.slice(-12)),
  medianAll: (history) => median(history),
  mean6: (history) => mean(history.slice(-6)),
  trimmed6: (history) => {
    const recent = history.slice(-6).sort((a, b) => a - b);
    return mean(recent.length >= 4 ? recent.slice(1, -1) : recent);
  },
  prior28: (history) => median([...history.slice(-6), DEFAULT_CYCLE_LENGTH]),
};

check(
  Object.values(estimators).every((estimate) => estimate([]) === 28),
  "empty-history estimate changed",
);
check(estimators.median6([27, 28, 45, 28, 29]) === 28, "frozen median lost outlier resistance");
check(estimators.median6([40, 27, 30, 28, 29, 31, 26]) === 28.5, "frozen window changed");
check(estimators.prior28([40]) === 34 && estimators.prior28([40, 40]) === 40, "prior weighting changed");

// A participant's separate stretches must never straddle the two groups.
const isHoldout = (id) => createHash("sha256").update(id).digest()[0] < 51;

// Each record: errors in days (predicted minus actual start) and how many
// completed cycles the app had learned from when it predicted.
const records = [];
const missedLogRecords = [];
for (const stretch of stretches) {
  for (let k = 0; k < stretch.length; k++) {
    const current = stretch[k];
    if (current.length === null) {
      continue; // conception cycle: no next period to predict
    }
    // The data has start dates only, so each period is logged as its first day.
    const periodDays = stretch.slice(0, k + 1).map((c) => c.start);
    const summary = forecast({
      today: current.start,
      periodDays,
      fertility: false,
    });
    const actual = addDays(current.start, current.length);
    const lastLength = stretch[k - 1]?.length ?? DEFAULT_CYCLE_LENGTH;
    const history = getCompletedCycleLengths(periodDays);
    const range = explainForecast(summary)?.range;
    const error = differenceInDays(summary.nextPeriod.date, actual);
    // Remove the previous start only; the current start and target remain known.
    // This is synthetic missingness, not an observed rate of forgotten logs.
    if (k >= 2) {
      const missing = periodDays.filter((_, index) => index !== periodDays.length - 2);
      const input = { today: current.start, periodDays: missing, fertility: false };
      const excludedStart = missing.at(-2);
      missedLogRecords.push({
        clean: error,
        missing: differenceInDays(forecast(input).nextPeriod.date, actual),
        excluded: differenceInDays(
          forecast({ ...input, incompleteCycleStarts: [excludedStart] }).nextPeriod.date,
          actual,
        ),
        ratio: missedLogRatio(getCompletedCycleLengths(missing)),
        holdout: isHoldout(current.id),
      });
    }
    records.push({
      range: range
        ? {
            contains: range.from <= actual && actual <= range.to,
            width: differenceInDays(range.to, range.from) + 1,
          }
        : null,
      holdout: isHoldout(current.id),
      irregular: (summary.stats.variabilityDays ?? 0) >= 5,
      intervalRatio: missedLogRatio(history),
      previousLength: history.at(-1) ?? null,
      history: k,
      ...Object.fromEntries(
        Object.entries(estimators).map(([name, estimate]) => [name, Math.round(estimate(history)) - current.length]),
      ),
      tide: error,
      fixed28: differenceInDays(addDays(current.start, 28), actual),
      lastCycle: differenceInDays(addDays(current.start, lastLength), actual),
    });
  }
}

// Wiring check: with no completed cycle the app must fall back to 28 days.
check(
  records.every((r) => r.history > 0 || r.tide === r.fixed28),
  "app did not fall back to 28 days without history",
);
check(
  records.every((r) => r.tide === r.median6),
  "app differs from the frozen six-cycle median",
);

function score(errors) {
  const mae = errors.reduce((sum, e) => sum + Math.abs(e), 0) / errors.length;
  const within2 = errors.filter((e) => Math.abs(e) <= 2).length / errors.length;
  return `${mae.toFixed(2)} d MAE, ${(within2 * 100).toFixed(1)}% within ±2 d`;
}

console.log(`${stretches.length} stretches, ${women} women`);
for (const [label, minHistory] of [
  ["all predictions", 0],
  ["1+ prior cycle", 1],
  ["6+ prior cycles", 6],
]) {
  const subset = records.filter((r) => r.history >= minHistory);
  console.log(`\n${label} (n=${subset.length})`);
  for (const method of ["tide", "fixed28", "lastCycle"]) {
    console.log(`  ${method.padEnd(10)} ${score(subset.map((r) => r[method]))}`);
  }
}

function meanAbsoluteError(rows, method) {
  return rows.reduce((sum, row) => sum + Math.abs(row[method]), 0) / rows.length;
}

const development = records.filter((r) => !r.holdout);
const candidates = Object.keys(estimators).filter((name) => name !== "median6");
// Holdout outcomes never choose the estimator. Do not retune after reading them.
const selected = candidates.reduce((best, name) =>
  meanAbsoluteError(development, name) < meanAbsoluteError(development, best) ? name : best,
);
check(development.length === 2450 && records.length - development.length === 694, "participant split changed");
console.log("\nDevelopment comparison (participant SHA-256 first byte >= 51)");
for (const method of ["median6", ...candidates]) {
  console.log(`  ${method.padEnd(10)} ${score(development.map((r) => r[method]))}`);
}
console.log(`\nSelected on development: ${selected}`);
for (const [label, include] of [
  ["holdout", (r) => r.holdout],
  ["holdout, 1 prior cycle", (r) => r.holdout && r.history === 1],
  ["holdout, 6+ prior cycles", (r) => r.holdout && r.history >= 6],
  ["holdout, recent SD >= 5 days", (r) => r.holdout && r.irregular],
  ["holdout, previous cycle < 25 days", (r) => r.holdout && r.previousLength !== null && r.previousLength < 25],
  ["holdout, previous cycle > 35 days", (r) => r.holdout && r.previousLength !== null && r.previousLength > 35],
  ["same full cohort", () => true],
]) {
  const subset = records.filter(include);
  console.log(`\n${label} (n=${subset.length})`);
  for (const method of ["median6", selected]) {
    console.log(`  ${method.padEnd(10)} ${score(subset.map((r) => r[method]))}`);
  }
}

// Diagnostic metrics describe this cohort; they do not tune a candidate. The range's
// half-widths are fitted on development participants only, below.
function errorTails(errors) {
  const sorted = errors.map(Math.abs).sort((a, b) => a - b);
  return {
    p90: sorted[Math.ceil(sorted.length * 0.9) - 1],
    over7: sorted.filter((error) => error > 7).length / sorted.length,
  };
}
check(errorTails([0, -1, 3, -10]).p90 === 10, "90th-percentile rank changed");
check(errorTails([0, -1, 3, -10]).over7 === 0.25, "large-error threshold changed");

function rangeCoverage(rows) {
  const ranges = rows.map((row) => row.range).filter((range) => range !== null);
  return {
    count: ranges.length,
    coverage: ranges.length ? ranges.filter((range) => range.contains).length / ranges.length : null,
    width: ranges.length ? ranges.reduce((sum, range) => sum + range.width, 0) / ranges.length : null,
  };
}
const rangeCheck = rangeCoverage([
  { range: null },
  { range: { contains: true, width: 5 } },
  { range: { contains: false, width: 3 } },
]);
check(rangeCheck.count === 2 && rangeCheck.coverage === 0.5 && rangeCheck.width === 4, "range denominator changed");
check(rangeCoverage([{ range: null }]).coverage === null, "absent ranges counted as misses");

console.log("\nCurrent predictor diagnostics (same cohort; no candidate selection)");
for (const [label, include] of [
  ["all", () => true],
  ["no prior cycles", (row) => row.history === 0],
  ["1+ prior cycle", (row) => row.history >= 1],
  ["6+ prior cycles", (row) => row.history >= 6],
  ["recent SD >= 5 days", (row) => row.irregular],
]) {
  const rows = records.filter(include);
  const tails = errorTails(rows.map((row) => row.tide));
  const range = rangeCoverage(rows);
  console.log(
    `  ${label} (n=${rows.length}): p90 absolute error ${tails.p90} d, ${(tails.over7 * 100).toFixed(1)}% over 7 d`,
  );
  console.log(
    range.count
      ? `    displayed ranges ${range.count}/${rows.length}, ${(range.coverage * 100).toFixed(1)}% contain target, mean inclusive width ${range.width.toFixed(1)} d`
      : "    no displayed ranges",
  );
}
console.log(`\nSynthetic previous-start omission (n=${missedLogRecords.length}; not real-world validation)`);
for (const method of ["clean", "missing", "excluded"]) {
  const errors = missedLogRecords.map((row) => row[method]);
  const tails = errorTails(errors);
  console.log(
    `  ${method.padEnd(10)} ${score(errors)}, p90 ${tails.p90} d, ${(tails.over7 * 100).toFixed(1)}% over 7 d`,
  );
}

// Calibrated ranges: fit one half-width per history stratum on development participants only,
// pin it to the app's table, then score holdout once. Do not refit after reading holdout.
const RANGE_LEVEL = 0.8;
const strata = RANGE_HALF_WIDTH_DAYS.map((row, index) => {
  const next = RANGE_HALF_WIDTH_DAYS[index + 1];
  return {
    label: next
      ? next.minCycles - row.minCycles === 1
        ? `${row.minCycles}`
        : `${row.minCycles}-${next.minCycles - 1}`
      : `${row.minCycles}+`,
    include: (r) => stratumIndex(RANGE_HALF_WIDTH_DAYS, r.history) === index,
  };
});
const fitted = strata.map(({ include }) =>
  conformalHalfWidth(
    development.filter(include).map((r) => r.tide),
    RANGE_LEVEL,
  ),
);
check(
  fitted.every((days, index) => days === RANGE_HALF_WIDTH_DAYS[index].days),
  `development fit ${fitted.join("/")} differs from src/domain/rangeTable.ts`,
);
const tableHalfWidth = (r) => RANGE_HALF_WIDTH_DAYS[stratumIndex(RANGE_HALF_WIDTH_DAYS, r.history)].days;
// Wiring check: the app's range is never narrower than its stratum's row.
check(
  records.every((r) => r.range !== null && r.range.width >= 2 * tableHalfWidth(r) + 1),
  "app range missing or narrower than src/domain/rangeTable.ts",
);
const percent = (range) => `${(range.coverage * 100).toFixed(1)}%, ${range.width.toFixed(1)} d`;
const tableOnly = (rows) =>
  percent(
    rangeCoverage(
      rows.map((r) => ({
        range: { contains: Math.abs(r.tide) <= tableHalfWidth(r), width: 2 * tableHalfWidth(r) + 1 },
      })),
    ),
  );
// The app's own range: ± max(shown recent SD rounded up, stratum half-width), from explainForecast.
const app = (rows) => percent(rangeCoverage(rows));

const holdout = records.filter((r) => r.holdout);
console.log(`\nCalibrated range (development fit, ${RANGE_LEVEL * 100}% target; holdout scored once)`);
console.log("  table: point ± stratum half-width; app: ± max(recent SD rounded up, stratum half-width)");
for (const [index, { label, include }] of strata.entries()) {
  const dev = development.filter(include);
  const held = holdout.filter(include);
  console.log(
    `  ${label.padEnd(4)} prior cycles: ±${fitted[index]} d (dev n=${dev.length}, ${tableOnly(dev)});` +
      ` holdout n=${held.length}: table ${tableOnly(held)}, app ${app(held)}`,
  );
}
for (const [label, include] of [
  ["all", () => true],
  ["recent SD >= 5 days", (r) => r.irregular],
]) {
  const held = holdout.filter(include);
  console.log(`  ${label} (holdout n=${held.length}): table ${tableOnly(held)}, app ${app(held)}`);
}
// Taking the larger of the two answers the development undercoverage below; the holdout row above checks it.
const irregularDev = development.filter((r) => r.irregular);
console.log(
  `  recent SD >= 5 days (dev n=${irregularDev.length}): table ${tableOnly(irregularDev)}, app ${app(irregularDev)}`,
);

// A band flags the latest completed interval when it is lo to hi times the median of up to six
// earlier intervals. Synthetic omissions join two real intervals; neither is observed app usage.
// The two bands were picked among four on the full cohort, holdout included, so every figure
// here is in-sample. The holdout line shows the same participants as the range check.
const ratiosOf = (rows, field) => rows.map((r) => r[field]).filter((ratio) => ratio !== null);
const cleanRatios = ratiosOf(records, "intervalRatio");
const omissionRatios = ratiosOf(missedLogRecords, "ratio");
const holdoutCleanRatios = ratiosOf(holdout, "intervalRatio");
const holdoutOmissionRatios = ratiosOf(
  missedLogRecords.filter((r) => r.holdout),
  "ratio",
);
const share = (ratios, lo, hi) => {
  const hits = ratios.filter((ratio) => lo <= ratio && ratio <= hi).length;
  return `${hits}/${ratios.length} (${((hits / ratios.length) * 100).toFixed(1)}%)`;
};
console.log("\nMissed-log band (latest interval / median of up to 6 earlier; 3+ earlier intervals)");
for (const [lo, hi] of [
  [MISSED_LOG_BAND.from, MISSED_LOG_BAND.to],
  [1.6, 2.5],
]) {
  console.log(
    `  ${lo}-${hi}x: clean intervals flagged ${share(cleanRatios, lo, hi)}, synthetic omissions caught ${share(omissionRatios, lo, hi)}`,
  );
  console.log(
    `    holdout only: clean intervals flagged ${share(holdoutCleanRatios, lo, hi)}, synthetic omissions caught ${share(holdoutOmissionRatios, lo, hi)}`,
  );
}
