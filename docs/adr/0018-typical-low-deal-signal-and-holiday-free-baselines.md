---
status: accepted
---

# Honest Deal Signal against Typical Low and Holiday-Free Baseline Probes

Comparing fares against the top of Google Flights' `typical_price_range` (`typicalHighTwd`) marked almost every fare on the Daily Flights board with a large `省 X%` badge (often 50–60%), even when Google Flights called the price "typical". Many cached Baselines were also probed on year-end holiday dates (12/28–1/1), inflating the stored range. Visitors lose trust when the board contradicts Google. This amends ADR 0013 (decisions 7 and 8).

> Amended by [ADR 0020](0020-deal-gated-midpoint-signal-and-rolling-72h-board.md): decisions 1 and 2 (`priceTwd < typicalLowTwd` gates admission, `Deal Signal` measures discount below the typical midpoint `(typicalLowTwd + typicalHighTwd) / 2` with ≥15% admission and ≥40% `steal`).

## Decision

1. **Compare against the typical low** (amends ADR 0013, decision 8): `computeDealSignal` compares `priceTwd` against the Route's `typicalLowTwd` (`Math.round((typicalLowTwd - priceTwd) / typicalLowTwd * 100)`, floored at 0). A fare inside or above Google's typical range has discount 0 and `normal` (shows nothing).
2. **Adjusted tiers and no footnote** (amends ADR 0013, decision 8): `steal` starts at `30%` (solid green stamp/pill with a flame), `below_market` is `15–29%` (plain green `省 X%` / `Save X%`), and `normal` is under `15%` (nothing shown). The expanded City Card drops the footnote explaining the comparison.
3. **Holiday-free Baseline probe dates** (amends ADR 0013, decision 7): the `google_flights` probe picks an ordinary midweek trip (Tuesday–Thursday outbound about 30 days after the digest date, returning 6 nights later) and advances a week at a time until the window clears year-end (`12/20–1/5`) and Lunar New Year (`±7 days`). Existing holiday-probed Baselines are refreshed once via the manual backfill using `SERPAPI_KEY_BASELINE`.

## Consequences

- Fewer fares carry a badge, and any badge shown means the fare is genuinely below Google's typical low rather than merely below a holiday or seasonal ceiling.
- No database migration is required (`flight_baselines` already stores `typical_low_twd`, and `daily_flights` is rescored at the next daily sync).
- Taiwanese government long weekends remain out of scope for the probe calendar; Lunar New Year dates are listed through 2030 and must be extended before then.
