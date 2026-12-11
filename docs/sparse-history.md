# Sparse-history stress evaluation

Run `pnpm validate:sparse` to exercise the production predictor with synthetic histories.
It makes no network requests. The JSON includes all 288 strata, source hashes, and sample
and metrics hashes. To keep an output locally:

```sh
mkdir -p .cache/validation
pnpm validate:sparse > .cache/validation/sparse-history.json
```

This is a stress test of the current rule. It does not estimate population accuracy,
validate fertility estimates, or support a clinical claim. The parameters are arbitrary;
the scenarios are not diagnoses or prevalence estimates. The [real-data backtest](backtest.md)
answers a different question on a selected cohort.

## Method

The default seed is `20261111`. Five seeded histories in each of four scenarios give
20 distinct synthetic histories. Each history has 17 latent cycle lengths and five-day
bleeding episodes. The scenarios use stable lengths (27–29 days), variable lengths
(20–60 days), genuine long lengths (45–90 days), and gradually increasing lengths
(23 plus the cycle index, with one day of jitter).

For the same current episode, the evaluator exposes 0, 1, 2, 3, 6 or 12 prior cycles.
Each window has four observation variants: all available episodes, one missed prior
episode, three missed prior episodes, and the first two bleeding days missing from
each episode. Missing episodes are the most recent prior episodes; their number is
capped by the available history. The current episode remains logged. True long intervals
are retained without filtering, splitting or invented periods.

Cutoffs advance to 4, 20 and 60 days after the current true onset. No further episodes
are logged during this follow-up, even when a latent period has occurred. The target is
always the first true onset strictly after the cutoff. So the later cutoffs also test what
happens when someone stops logging.

Every mask and history window shares its history's truth, cutoff and target. Only observed
bleeding days at or before the cutoff reach `forecast`; future truth is used only for
scoring. `explainForecast` supplies the displayed range. No estimator is tuned or selected.

There are 1,440 paired cases, with five histories per full scenario/history/mask/cutoff
stratum. These cases are correlated; they are not 1,440 independent people.

## Metrics

- MAE, nearest-rank p90 of absolute error, and errors over seven days use returned
  estimates as their denominator. Seven days is an evaluation threshold.
- A decline is a null next-period date; its rate uses all cases. Returned dates at or
  before the cutoff are counted separately as already due and remain in error metrics.
- Coverage and mean inclusive width use the ranges the explainer supplies, one per returned
  estimate. Their count is reported alongside coverage. The ranges aim at 80% on the
  [backtest's](backtest.md#calibrated-ranges) real cycles; these synthetic scenarios were not
  part of that fit, so their coverage says nothing about calibration.

## Results

Run on 2026-12-11 with the 80% range. Two complete JSON outputs were byte-identical.
The command took about 0.32 seconds on the development machine, including module loading;
this is not a phone-runtime benchmark.

| Cutoff after current onset | Cases | Declines | Returned dates already due |
| --- | ---: | ---: | ---: |
| 4 days | 480 | 0 | 0 |
| 20 days | 480 | 0 | 0 |
| 60 days | 480 | 344 | 59 |

Across this deliberately mixed stress sample, 1,096 estimates had 14.2-day MAE and
39-day p90 error; 520/1,096 (47.4%) missed by more than seven days. There were
344/1,440 declines (23.9%). Every estimate had a range: 649 of 1,096 covered the target
(59.2%), with a mean inclusive width of 27.3 days. Stable and gradually shifting histories were
covered 91% and 70% of the time; variable and genuine long ones only 49% and 35%. These aggregates depend on the arbitrary mix;
use the strata in the JSON to see which failure mode contributed.

For clean observations at the early cutoff, each cell below is MAE / p90 in days,
from five histories. With zero prior cycles, one current bleeding episode is still logged.

| Prior latent cycles | Stable | Variable | Genuine long | Gradual shift |
| --- | ---: | ---: | ---: | ---: |
| 0 | 0.6 / 1 | 14.2 / 29 | 37.8 / 53 | 7.0 / 8 |
| 1 | 1.2 / 2 | 9.4 / 40 | 16.8 / 33 | 0.8 / 1 |
| 2 | 1.0 / 2 | 13.0 / 39 | 15.6 / 24 | 1.0 / 1 |
| 3 | 1.2 / 2 | 11.2 / 37 | 14.2 / 27 | 1.8 / 2 |
| 6 | 0.8 / 2 | 12.2 / 36 | 12.6 / 27 | 3.2 / 5 |
| 12 | 0.8 / 2 | 12.2 / 36 | 12.6 / 27 | 3.2 / 5 |

The full JSON reports errors, declines, range coverage and width for every mask and
cutoff as well. Sparse long histories expose the default's limits; variable histories
remain hard even with more observations. The results argue for showing honest uncertainty,
not for switching to another estimator.

Reproduction hashes:

```text
sample:  d00c2ceb5f284236b613bf7780d037e90734006e94d72815220433335deda00e
metrics: a631a09bc367c338111a0ac67402e0ea199e903a573ae613f416871999f3ba17
```

The output also hashes the predictor, date helpers and evaluator. Tests check pairing,
prospective targets, applied masks, genuine long intervals, metric denominators,
reproducibility and production wiring. A denominator mutation fails the metrics test.
