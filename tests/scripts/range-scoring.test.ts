// biome-ignore lint/correctness/noNodejsModules: exercise the scoring helpers in their real Node runtime.
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

function check(source: string) {
  return execFileSync(
    "node",
    [
      "--input-type=module",
      "-e",
      `import assert from 'node:assert/strict';
         import { conformalHalfWidth, errorTails, historyStrata, rangeCoverage, stratumIndex } from './scripts/rangeScoring.mjs';
         import { missedLogRatio } from './src/domain/missedLog.ts';
         ${source}
         console.log('ok');`,
    ],
    { encoding: "utf8" },
  );
}

it("takes the ceil((n + 1) * level)-th smallest absolute error, capped at the largest", () => {
  expect(
    check(`
    // n = 4: rank ceil(5 * 0.8) = 4, the largest.
    assert.equal(conformalHalfWidth([3, -1, 0, -7], 0.8), 7);
    // n = 9: rank ceil(10 * 0.8) = 8.
    assert.equal(conformalHalfWidth([1, 2, 3, 4, 5, 6, 7, 8, 9], 0.8), 8);
    // n = 1: rank ceil(2 * 0.8) = 2 is capped at 1.
    assert.equal(conformalHalfWidth([-2], 0.8), 2);
    assert.throws(() => conformalHalfWidth([], 0.8));
  `),
  ).toBe("ok\n");
});

it("puts a cycle count in the last table row whose minimum it reaches", () => {
  expect(
    check(`
    const table = [{ minCycles: 0 }, { minCycles: 1 }, { minCycles: 2 }, { minCycles: 6 }];
    assert.deepEqual([0, 1, 2, 5, 6, 40].map((k) => stratumIndex(table, k)), [0, 1, 2, 2, 3, 3]);
  `),
  ).toBe("ok\n");
});

it("compares the latest interval with the median of up to six earlier ones", () => {
  expect(
    check(`
    assert.equal(missedLogRatio([28, 30]), null);
    assert.equal(missedLogRatio([28, 30, 56]), null);
    assert.equal(missedLogRatio([28, 30, 29, 58]), 2);
    // Only the six intervals before the latest count: the early 90 drops out.
    assert.equal(missedLogRatio([90, 20, 20, 20, 30, 30, 30, 50]), 2);
  `),
  ).toBe("ok\n");
});

it("labels each table row and files a record under exactly one", () => {
  expect(
    check(`
    const strata = historyStrata([{ minCycles: 0 }, { minCycles: 1 }, { minCycles: 2 }, { minCycles: 6 }]);
    assert.deepEqual(strata.map((s) => s.label), ['0', '1', '2-5', '6+']);
    assert.deepEqual(strata.map((s) => s.include({ history: 5 })), [false, false, true, false]);
  `),
  ).toBe("ok\n");
});

it("takes the nearest-rank 90th percentile and counts errors over 7 days", () => {
  expect(
    check(`
    assert.deepEqual(errorTails([0, -1, 3, -10]), { p90: 10, over7: 0.25 });
    // Exactly 7 days is not over 7.
    assert.equal(errorTails([7, -7]).over7, 0);
  `),
  ).toBe("ok\n");
});

it("leaves rows without a range out of coverage", () => {
  expect(
    check(`
    const rows = [{ range: null }, { range: { contains: true, width: 5 } }, { range: { contains: false, width: 3 } }];
    assert.deepEqual(rangeCoverage(rows), { count: 2, coverage: 0.5, width: 4 });
    assert.deepEqual(rangeCoverage([{ range: null }]), { count: 0, coverage: null, width: null });
  `),
  ).toBe("ok\n");
});

// Loads Vite, so only the tests that need it pay for the import.
const BENCHMARK = `
    import { bootstrapDifference, current, pickSplit, pointMetrics, scoreRange } from './scripts/rangeBenchmark.mjs';`;

// Signed errors 0, +10, -9 and +5 days around a 28 ± 4 day range, over three participants.
const RECORDS = `${BENCHMARK}
    const record = (id, actual) => ({ id, predicted: 28, actual, lo: 24, hi: 32 });
    const records = [record('a', 28), record('a', 38), record('b', 19), record('c', 33)];
    const later = (r) => ({ lo: r.lo, hi: r.hi + 6 });`;

it("scores a range by coverage, inclusive width and large misses left outside it", () => {
  expect(
    check(`${RECORDS}
    assert.deepEqual(scoreRange(records, current),
      { n: 4, coverage: 0.25, meanWidth: 9, medianWidth: 9, missesOver7Outside: 2 });
    assert.deepEqual(scoreRange(records, later),
      { n: 4, coverage: 0.75, meanWidth: 15, medianWidth: 15, missesOver7Outside: 1 });
    assert.deepEqual(pointMetrics(records),
      { n: 4, mae: 6, medianAe: 7, within2: 0.25, within3: 0.25, late7: 0.25, early7: 0.25 });
  `),
  ).toBe("ok\n");
});

it("hides the outcome from a candidate and rejects a range that misses the estimate", () => {
  expect(
    check(`${RECORDS}
    scoreRange(records, (r) => { assert.equal('actual' in r, false); return current(r); });
    assert.throws(() => scoreRange(records, () => ({ lo: 29, hi: 40 })), /around the estimate/);
    assert.throws(() => scoreRange(records, () => ({ lo: 24.5, hi: 32 })), /whole days/);
  `),
  ).toBe("ok\n");
});

it("repeats the bootstrap under one seed and resamples whole participants", () => {
  expect(
    check(`${RECORDS}
    const many = Array.from({ length: 20 }, (_, i) => record('p' + i, 24 + i));
    // One resample per seed: the intervals of 2,000 agree by chance even when unseeded.
    const draws = () => [1, 2, 3, 4, 5].map((seed) => bootstrapDifference(many, later, { resamples: 1, seed }));
    assert.deepEqual(draws(), draws());
    assert.equal(new Set(draws().map((draw) => JSON.stringify(draw))).size > 1, true);
    // One participant is one cluster, so every resample is the same four records.
    const one = records.map((r) => ({ ...r, id: 'a' }));
    assert.deepEqual(bootstrapDifference(one, later),
      { coverage: [0.5, 0.5], meanWidth: [6, 6], missesOver7Outside: [-1, -1] });
  `),
  ).toBe("ok\n");
});

it("finds no difference when the current range is the candidate", () => {
  expect(
    check(`${RECORDS}
    assert.deepEqual(bootstrapDifference(records, current),
      { coverage: [0, 0], meanWidth: [0, 0], missesOver7Outside: [0, 0] });
  `),
  ).toBe("ok\n");
});

it("scores the development group unless the holdout is asked for", () => {
  expect(
    check(`${BENCHMARK}
    const records = [{ id: 'a', holdout: false }, { id: 'b', holdout: true }];
    assert.deepEqual(pickSplit(records).map((r) => r.id), ['a']);
    assert.deepEqual(pickSplit(records, { holdout: true }).map((r) => r.id), ['b']);
  `),
  ).toBe("ok\n");
});
