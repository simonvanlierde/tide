// 80% split-conformal half-widths, in days, by how many completed cycles the forecast learned
// from. Fitted on the backtest's development participants only (docs/backtest.md, "Calibrated
// ranges"); `pnpm backtest` stops when a refit disagrees with this table.
export const RANGE_HALF_WIDTH_DAYS = [
  { minCycles: 0, days: 6 },
  { minCycles: 1, days: 5 },
  { minCycles: 2, days: 4 },
  { minCycles: 6, days: 3 },
] as const;
