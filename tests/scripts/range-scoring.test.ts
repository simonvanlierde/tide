// biome-ignore lint/correctness/noNodejsModules: exercise the scoring helpers in their real Node runtime.
import { execFileSync } from "node:child_process";
// biome-ignore lint/correctness/noNodejsModules: the child process needs a filtered environment.
import process from "node:process";
import { expect, it } from "vitest";

// A git hook exports GIT_DIR and friends, which would point the candidate check at this repo.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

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
    { encoding: "utf8", env: ENV },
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
    import { benchmarkRecords, bootstrapDifference, current, formatDifference, loadCandidates, pointMetrics, scoreRange, STRATA } from './scripts/rangeBenchmark.mjs';`;

// Errors of +3, +7, +8, -4 (a), +8, -8 (b), +6 (c) and 0 (d) days: exact thresholds, outcomes on
// both range ends, and unequal widths, participants and late and early shares.
const RECORDS = `${BENCHMARK}
    const record = (id, error, before, after) =>
      ({ id, holdout: false, predicted: 28, actual: 28 + error, lo: 28 - before, hi: 28 + after });
    const records = [
      record('a', 3, 4, 4), record('a', 7, 4, 4), record('a', 8, 4, 4), record('a', -4, 4, 4),
      record('b', 8, 6, 6), record('b', -8, 4, 4), record('c', 6, 6, 6), record('d', 0, 8, 8),
    ];
    const later = (r) => ({ lo: r.lo, hi: r.hi + (r.hi === 32 ? 4 : 1) });`;

it("scores a range by coverage, inclusive width and large misses left outside it", () => {
  expect(
    check(`${RECORDS}
    assert.deepEqual(scoreRange(records, current),
      { n: 8, coverage: 0.5, meanWidth: 11, medianWidth: 9, missesOver7Outside: 3 });
    assert.deepEqual(scoreRange(records, later),
      { n: 8, coverage: 0.75, meanWidth: 13.875, medianWidth: 13, missesOver7Outside: 2 });
    assert.deepEqual(pointMetrics(records),
      { n: 8, mae: 5.5, medianAe: 6.5, within2: 0.125, within3: 0.25, late7: 0.25, early7: 0.125 });
  `),
  ).toBe("ok\n");
});

it("hides outcome, participant and split from a candidate and rejects a range that misses the estimate", () => {
  expect(
    check(`${RECORDS}
    scoreRange(records, (r) => { assert.deepEqual(Object.keys(r), ['predicted', 'lo', 'hi']); return current(r); });
    assert.throws(() => scoreRange(records, () => ({ lo: 29, hi: 40 })), /around the estimate/);
    assert.throws(() => scoreRange(records, () => ({ lo: 24.5, hi: 32 })), /whole days/);
  `),
  ).toBe("ok\n");
});

it("repeats the bootstrap under one seed and resamples whole participants", () => {
  expect(
    check(`${RECORDS}
    // One resample per seed: the intervals of 2,000 agree by chance even when unseeded.
    const draws = () => [1, 2, 3, 4, 5].map((seed) => bootstrapDifference(records, later, { resamples: 1, seed }));
    assert.deepEqual(draws(), draws());
    assert.equal(new Set(draws().map((draw) => JSON.stringify(draw))).size > 1, true);
    // One participant is one cluster, so every resample is the same eight records.
    const one = records.map((r) => ({ ...r, id: 'a' }));
    assert.deepEqual(bootstrapDifference(one, later),
      { coverage: [0.25, 0.25], meanWidth: [2.875, 2.875], missesOver7Outside: [-1, -1] });
    assert.deepEqual(bootstrapDifference(records, later),
      { coverage: [0.0, 0.46153846153846156], meanWidth: [1.0, 3.7857142857142856], missesOver7Outside: [-3, 0] });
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

it("prints candidate minus current next to its interval", () => {
  expect(
    check(`${BENCHMARK}
    const ci = { coverage: [0.01, 0.05] };
    assert.equal(formatDifference('coverage', { coverage: 0.5 }, { coverage: 0.53 }, ci, { scale: 100, digits: 1 }),
      '3.0 [1.0, 5.0]');
  `),
  ).toBe("ok\n");
});

it("builds the development records unless the holdout is asked for", () => {
  expect(
    check(`${BENCHMARK}
    import { runnerImport } from 'vite';
    import { isHoldout } from './scripts/backtestData.mjs';
    const { module: cycle } = await runnerImport('/src/domain/cycle.ts', { configFile: false });
    const ids = Array.from({ length: 100 }, (_, i) => 'synthetic-' + i);
    const day = (offset) => new Date(Date.UTC(2020, 0, 1 + offset)).toISOString().slice(0, 10);
    const development = ids.find((id) => !isHoldout(id));
    const held = ids.find(isHoldout);
    const stretches = [
      [[0, 24], [24, 40], [64, 31], [95, null]].map(([offset, length]) => ({ id: development, start: day(offset), length })),
      [{ id: held, start: day(0), length: 28 }],
    ];
    const sizes = { development: 3, holdout: 1 };
    const records = benchmarkRecords(cycle, stretches, [], sizes);
    assert.deepEqual(records.map((r) => [r.id, r.history, r.previousLength, r.predicted, r.actual]),
      [[development, 0, null, 28, 24], [development, 1, 24, 24, 40], [development, 2, 40, 32, 31]]);
    assert.deepEqual(benchmarkRecords(cycle, stretches, ['--holdout'], sizes).map((r) => r.id), [held]);
    assert.throws(() => benchmarkRecords(cycle, stretches, []), /participant split changed/);
  `),
  ).toBe("ok\n");
});

it("reports the histories of 1 to 5 cycles as one group", () => {
  expect(
    check(`${BENCHMARK}
    const [, include] = STRATA.find(([label]) => label === '1-5 prior cycles');
    assert.deepEqual([0, 1, 5, 6].map((history) => include({ history })), [false, true, true, false]);
  `),
  ).toBe("ok\n");
});

it("loads a candidate for the holdout only when its file is committed as it stands", () => {
  expect(
    check(`${BENCHMARK}
    import { execFileSync } from 'node:child_process';
    import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    const repo = mkdtempSync(join(tmpdir(), 'candidate-'));
    try {
      const git = (...args) => execFileSync('git', ['-C', repo, ...args], {
        stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      });
      const file = join(repo, 'same.mjs');
      const refused = () => assert.rejects(loadCandidates(['--holdout', file]), /untracked or modified/);
      const commit = (...args) =>
        git('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'test', ...args);
      git('init', '-q');
      // Without a commit, comparing with HEAD fails and hides a missing untracked check.
      commit('--allow-empty');
      writeFileSync(file, 'export default (r) => ({ lo: r.lo, hi: r.hi });');
      await refused();
      assert.equal((await loadCandidates([file]))[0][0], 'same');
      git('add', 'same.mjs');
      await refused();
      commit();
      assert.equal((await loadCandidates(['--holdout', file]))[0][0], 'same');
      appendFileSync(file, '// tuned');
      await refused();
      git('add', 'same.mjs');
      await refused();
      await assert.rejects(loadCandidates(['--holdot']), /usage/);
    } finally {
      rmSync(repo, { recursive: true });
    }
  `),
  ).toBe("ok\n");
});
