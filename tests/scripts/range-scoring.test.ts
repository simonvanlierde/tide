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
         import { conformalHalfWidth, stratumIndex } from './scripts/rangeScoring.mjs';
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
