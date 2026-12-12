# Predictor performance

The cycle model should stay cheap as a history grows. The benchmarks here use synthetic
28-day cycles with five bleeding days each. They measure model work, not browser input
latency, rendering, local storage or performance on a phone.

## Run the benchmark

```sh
pnpm benchmark
```

It reports the median and 95th percentile of 21 warmed batches for one, five and twenty
years of history. The output includes Node and CPU information. Run with little competing
work; repeat a comparison before relying on a small timing difference.

To compare another source tree using the same harness and installed Vite version:

```sh
pnpm benchmark path/to/other/tide
```

Use the same machine, CPU affinity and fixture for both trees. The benchmark checks that
its regular synthetic history still predicts a 28-day cycle.

## 0.5.0 compared with 0.4.0

Both versions ran one after the other on 12 November 2026: the `v0.4.0` tag and the 0.5.0
candidate, on logical CPU 4 of a Ryzen 7 H 255 with Node 26.13.0 and the same Vite loader.
The shared host's load average moved between about 16 and 6, so read the direction, not exact ratios.

| History | Operation | 0.4.0 median / p95 | 0.5.0 median / p95 |
| --- | --- | --- | --- |
| 1 year, 65 logs | Period duration | 0.056 / 0.097 ms | 0.050 / 0.091 ms |
| 1 year, 65 logs | Forecast | 0.147 / 0.204 ms | 0.217 / 0.288 ms |
| 1 year, 65 logs | Add 14 days | 0.021 / 0.026 ms | 0.241 / 0.277 ms |
| 5 years, 325 logs | Period duration | 0.496 / 0.661 ms | 0.296 / 0.314 ms |
| 5 years, 325 logs | Forecast | 1.05 / 1.38 ms | 1.29 / 1.60 ms |
| 5 years, 325 logs | Add 14 days | 0.395 / 0.412 ms | 1.24 / 1.45 ms |
| 20 years, 1,300 logs | Period duration | 4.47 / 5.87 ms | 1.33 / 2.00 ms |
| 20 years, 1,300 logs | Forecast | 6.86 / 7.12 ms | 7.28 / 8.62 ms |
| 20 years, 1,300 logs | Add 14 days | 3.19 / 3.87 ms | 6.75 / 8.53 ms |

0.4.0 has no range logging, so its "Add 14 days" logs the same fourteen dates one at a time.
0.5.0 also reconciles incomplete-cycle markers and calendar ids, which 0.4.0 didn't track, so it
does more work. Assertions checked the period length, next-period date and added dates in both.

A second pass in reverse order repeated the twenty-year results: duration 4.38 to 1.41 ms, and
range 3.13 to 6.13 ms. The small forecast difference flipped direction (6.97 to 6.18 ms), so it
shows neither a speed-up nor a regression. Correctness and the bundle budget are the release
gates; timing isn't.

A later check on 12 November ran with less load on the host (load average about 2 to 4), with
the same fixture and CPU, in both orders. At twenty years, the duration median fell from 2.90 to
1.26 ms and range logging rose from 2.92 to 5.45 ms. The forecast median rose from 5.00 to 5.55 ms
in both orders, because 0.5.0 also builds the timeline and statistics that 0.4.0 didn't return.
One-year operations stayed under 0.3 ms. Both versions passed the same assertions. This confirms
the faster duration and the slower range logging; it doesn't measure browser or phone latency.

## 0.7.0 compared with 0.6.0

The forecast now reuses the same pass over logged periods to find cycle starts and
calculate period length. With 20 years of synthetic history, the median forecast
took 3.46–5.31 ms on the 0.7.0 candidate and 11.7–16.4 ms on 0.6.0.
Each range gives the medians from two runs, with the versions run in the opposite
order on the same logical CPU. The shared host was busy and the timings varied.
These runs measure the model in Node, so they give no timing for the browser or a phone.

## Known costs

Range logging reconciles the history once, however many days it adds; a test checks that.
Tests have no timing thresholds, so a busy CI runner can't fail them.

Looking up past fertile windows still scans later windows, so old months cost more. On a
twenty-year history the oldest month costs more than the current one; `pnpm benchmark`
doesn't measure it. A binary search is the next step if browser profiling shows this matters.

The predictor stays internal. The app, the tests and the backtest already share one
implementation, and no other project needs it as a package.
