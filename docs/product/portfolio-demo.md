# Portfolio demonstration

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Screen and source

`/dashboard/portfolio` requires an account and appears beside Terminal in the dashboard.
It shows a fictional USD perpetual portfolio, fixed at 00:00 UTC on
October 11, 2026. Its 61 daily observations start on August 12. There are 18 closed trades
and three open positions. No wallet, DEX or real balances are connected.

The period selects 7 days, 30 days or all history. It changes performance, drawdown, realized
P&L, closed-trade statistics and history together. Current portfolio value, open positions
and unrealized P&L stay at the latest snapshot, as labeled. Search (asset or trade ID), side
and result filters compose and show a filtered net total. They do not change the overview.
Tables sort on underlying numbers/dates. Each trade opens an Arc drawer with its prices,
dates, size, gross result, fees and net result; closing it returns keyboard focus.

The screen keeps labels, dates, counts and fee context concise. Calculation explanations and
demo methodology live in this document, without a page footer or educational captions. Trade
notes appear only when populated; the fixture has no placeholder notes.
The owner's requested presentation omits the Demo data badge and trade-detail label.

## Calculation conventions (demo version 1)

- Initial cash is $25,000.00. Positions are linear USD perpetuals. No transfers, funding,
  partial fills, slippage, liquidation or margin requirements are modeled. Leverage and
  buying power are not displayed.
- Prices and fees use integer USD cents; sizes use millionths of an asset. Products stay
  within the safe integer range. Each marked P&L rounds to the nearest cent, ties away from
  zero. Averages round to cents for display; rates use the unrounded ratio.
- Long gross P&L = (exit or mark price − entry price) × size. Short gross P&L reverses that
  difference. A closed trade's net result subtracts both recorded fees, once.
- Cash = initial cash + net closed P&L − entry fees for positions still open. Unrealized P&L
  is the gross marked result of open positions. Equity = cash + unrealized P&L. Open notional
  is never added to equity.
- The opening observation is exactly 7 or 30 days before the end, or the first observation
  for all time. Closed trades satisfy `start < exit <= end`. Charts include both endpoints
  (8 or 31 observations). A trade closing at the opening observation is already in the
  starting balance, outside period realized P&L.
- Period equity change = period realized P&L + change in unrealized P&L − change in open
  entry fees. It need not equal realized P&L.
- Drawdown = `(equity − running peak) / running peak`. The peak starts at the period's
  opening equity. Maximum drawdown is its most negative value. This daily, period-local
  measure does not capture intraday losses or earlier peaks outside a shorter period.
- Wins have positive net P&L, losses negative net P&L. Flat trades stay in the win-rate
  denominator and neither average. Empty statistics say Not available, No wins or No losses.

Ending equity is $28,653.32 = $27,615.32 cash + $1,038.00 unrealized P&L. All-time net closed
P&L is $2,631.32 and open entry fees are $16.00. Over 30 days, realized P&L is $1,564.85 across
11 closed trades and equity changes by $2,757.83.

## Boundaries and failure states

`apps/web/public/demo/portfolio-v1.json` is the single deterministic source of executions and
daily marks. The public asset contains no personal information. `features/portfolio/model.ts`
contains presentation-only projections. Runtime validation checks version, provenance,
chronology, bounded amounts, duplicate IDs, complete marks and positive equity. The asset
load is cancellable, with a 10-second deadline and 100 KB limit. Failure offers Retry loading;
an empty source offers Reload demo. Tests intercept the asset, without product debug controls.

This interface demonstration introduces no authoritative portfolio service or market provider.
It does not change the terminal's mock policy in [ADR 0006](../decisions/0006-mock-providers.md).
Real/imported records require Rust-owned accounting, versioning, owner isolation and source
deduplication. The demo projections must not be repurposed as a real-funds authority.
The snapshot is independent of the terminal’s hourly simulated account attachments; unifying
those sources belongs to the future Rust portfolio domain.

Tests independently reconcile every daily observation and cover direction, fees, rounding,
period boundaries, drawdown and empty statistics. Browser coverage exercises loading, 503,
malformed data, retry, empty sources, absent closed/open positions and long notes. See the
[execution plan](../plans/completed/portfolio-demo.md) for validation evidence and limitations.
