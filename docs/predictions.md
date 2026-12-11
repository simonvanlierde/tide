# How predictions work

Tide works out every estimate on your device, from the bleeding days you log. Tide does not upload
what you log. The code is in `src/domain/cycle.ts`.

- **Cycles.** A gap of **10+ days** between logged bleeding days starts a new cycle. Bleeding days separated by a shorter gap
  belong to the same period in the model. Spotting does not count toward these estimates.
- **Cycle length.** The **median of your last 6 completed cycles**, counted in days between
  starts. I use the median so one odd cycle doesn't skew it, and only recent cycles because cycle
  length drifts. Cycles marked incomplete are left out. When no complete cycles are available,
  Tide uses **28 days**.
- **Period length.** The average length of your past periods, measured from the first to the last
  logged bleeding day in each period. Tide keeps the estimate within **2–7 days**. This is a limit
  on the estimate, not an assessment of your health. It leaves out the latest period until at least
  **5 days** have passed since its last logged bleeding day. It uses **4 days** when there's no history.
- **Next period.** The most recent cycle start plus the estimated cycle length.
- **Range.** Today shows it under the date, until the period is late: the next period date, give or take a number of days
  that depends on how many complete cycles you have logged: **±6** with none, **±5** with 1, **±4** with 2–5 and **±3**
  with 6 or more. When your recent cycles vary more than that, the range uses their standard
  deviation (to one decimal, as Cycle insights shows it), rounded up to whole days, instead. The widths come from a [backtest](backtest.md#calibrated-ranges)
  on real cycle records: there, about 8 in 10 next periods started inside the range. That was one
  selected group of people, so it is not a guarantee for you. Your period can start outside it.
- **Ovulation.** **14 days before** the next predicted period, because the luteal phase (the part
  after ovulation) varies less than the part before it. A cycle shorter than 15 days puts ovulation
  on the day after it starts, never before. Tide uses calendar dates only and does not confirm
  ovulation with temperature or hormone tests.
- **Fertile window.** From 5 days before ovulation to 1 day after, because sperm survive about
  5 days and the egg about 1. It **widens with the standard deviation of your recent cycles**
  (capped at ±5 days), so it stays tight for regular cycles and gets wider for irregular ones. The
  spread is rounded down, so a cycle-length spread of 1 to 1.99 days widens each side by 1 day: a
  fairly regular cycle shows −6 to +2, not −5 to +1. The days after ovulation do not come from
  biology, since the egg lives about a day. They cover not knowing the ovulation day. Tide has no
  data with confirmed ovulation, so it does not narrow them.
- **Phase.** Menstrual on a logged bleeding day. Otherwise follicular, ovulation (the estimate
  ±1 day) or luteal, read from the ovulation estimate. With fertility estimates off, Tide makes no
  ovulation estimate, so every other day is simply "between periods".

If the expected start is more than **10 days** overdue with no new period logged, Tide stops showing
the current forecast. Your history stays saved. Log a period when it starts to get a new estimate.

## Cycle insights

On Today, **Cycle insights** has **How was this worked out?**, which shows these steps with your
own numbers. It also lists your latest 12 completed cycles as a chart and a table, oldest first.

Tick **Incomplete** when a cycle is missing logs. Its days stay in the calendar, but its length
no longer counts toward the next-period estimate, regularity or the range, and its past fertility
estimates are hidden. Period length still uses its bleeding days. Changing the cycle's start or
end clears the mark, so it can't move to a different cycle. Backups keep the marks.

A cycle 1.7 to 2.3 times the median of up to 6 completed cycles before it (at least 3) gets a
line beside its box: "About twice your usual length. If you missed logging a period, tick
Incomplete." Tide never ticks it for you, since a long cycle can be real. The
[missing-log stress test](backtest.md#missing-log-stress-test) chose that band.

## Calendar file

**Settings → Data → Add to calendar** saves your next 3, 6 or 12 expected period starts (3 by default) as all-day
events in an `.ics` file, made on your device. The events are marked private and don't show you
as busy. The private flag doesn't encrypt them: who sees them depends on your calendar's sharing
settings.

Each event has an id built from its cycle number and a random value made on the first export.
Import a newer file and the events move rather than duplicate. Logging a newer period, undoing it,
removing your newest period, moving a start by up to a week or marking a cycle incomplete keeps the
numbers, so the value stays. The random value travels in a backup, so a restored device keeps
updating the same events. A backup without one keeps this device's value only when it holds the
same cycles, give or take newer ones. Any other change to the cycle starts, importing older
history or deleting all data makes a new value. The next file then adds new events, and you
delete the old ones by hand.

## How well it works

- The [backtest](backtest.md) scores the next-period date on 3,144 real cycles and compares it with simple baselines.
- The [sparse-history stress test](sparse-history.md) checks missed logs, short histories and long or shifting cycles on synthetic data.

The estimates are for information only. They are not a form of birth control.
