# Portfolio demonstration

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Screen and source

`/dashboard/portfolio` requires an account and appears beside Terminal in the dashboard.
It shows a fictional USD perpetual portfolio, fixed at 00:00 UTC on
October 11, 2026. Its 61 daily observations start on August 12. There are 38 closed trades
across BTC, ETH, SOL, BNB, AAVE, AVAX, LINK and UNI, and three open positions.
No wallet, DEX or real balances are connected.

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

## Analytics and interaction

The three overview cards are non-interactive summaries with decorative sparklines. Performance
switches between Equity, Realized, Unrealized and Drawdown without replacing the overview or
trade statistics. All four charts use the selected period and support keyboard date selection.
Realized P&L starts at zero at the period boundary and accumulates closed results after fees;
unrealized P&L shows each daily snapshot's open marked result. Dollar axes and tooltips remain
separate from drawdown percentages. The Performance panel adapts Arc's public Metrics dashboard
preview: four value tabs, a sliding underline and one chart with an optional comparison.
The Equity tab shows current equity with its period change underneath; Realized shows period
net results, Unrealized the current open result, and Drawdown the latest and maximum drop.
Below a 640px panel width, the tabs form a two-by-two grid; below 460px, the plot is 168px tall.
The three overview cards remain static, and the other analytics keep their existing layout.

Compare overlays the immediately preceding complete 7- or 30-day window as a dashed line,
aligned by elapsed day. Both dates appear in the chart readout and both ranges in its legend.
Equity compares absolute account values; Unrealized compares daily open marked results.
Each period's Realized curve starts at zero and each Drawdown curve starts from its own peak.
The boundary observation is shared, but a trade closing on it belongs only to the previous
period. Compare is disabled for all history or fewer than two full windows, with a short
explanation. No missing prior values are filled with zero.

The P&L waterfall adapts the public Arc MRR waterfall preview to gross profits, gross losses,
fees and net realized P&L. Its headline and three summaries reconcile to the selected period.
The shared period filter morphs bars, connectors and value labels; totals roll and contributor
rows animate to their new order. USD / % of equity changes the chart units only: the percentage
denominator is the period's opening equity, while the headline and trade amounts stay in USD.

Mouse hover previews a movement and its contributing trades. The preview remains available
while moving into the list, and leaving the block restores the selected movement. Click or
touch selects a bar; arrow keys, Home and End select and focus it. Selection has a polite
announcement, and the chart has a text summary and a clipped, accessible data table. Reduced
motion updates immediately. Below an 800px container the list moves under the chart; it stays
scrollable at a bounded height. Each trade opens the existing drawer and receives focus again
on close. A small gross gain still appears in gross profits when fees make its net result a loss.

Asset charts adapt the public Arc Small multiples preview. The Assets popover selects one to
eight panels from the available catalog. The initial selection ranks absolute period P&L, so a
large loss is not hidden behind small winners. Selection persists across period and sort changes.
Four columns fit wide containers; phones show two, with labels and controls wrapping.

Each curve shows cumulative net realized P&L, starting at zero at the period boundary and
stepping on closing dates. Independent scales are the default so each asset's variations stay
visible. Shared scales compare size; independent scales compare shape.
Lines, areas, dots and axis labels spring together when scales change. The dashed portfolio
line uses its own scale and includes all assets, even those not selected, as does the Total
readout. It is context for the overall shape, not another amount on the asset's y axis.

P&L, 7d P&L and Name reorder stable panels with an animation. The recent change is in dollars
for the latest seven days available in the selected period; no growth percentage divides by a
zero or negative cumulative result. Flat means every daily value in that window is unchanged,
not merely that its endpoints match. The dim switch fades flat content while preserving labels
and dividers. Hover, touch tap/drag and one keyboard cursor read all selected assets together.
Arrows move a day, Page up/down a week, Home/End reach the endpoints, and Escape returns to the
latest values. Reduced motion updates immediately; an accessible table and live announcements
carry the same values. View trades filters and focuses the existing trade history.

Open exposure uses current marks and position sizes, independent of the selected performance
period. Gross notional is long plus short notional; net notional is long minus short. Asset
shares use gross notional, preserving both sides of a hedge. This is not asset allocation,
margin, leverage or a measure of maximum loss.

Additional statistics use closed trades in the selected period:

- Profit factor = sum of positive net results / absolute sum of negative net results.
  No negative results displays No losses; no trades displays an em dash. A losing-only
  sample has a factor of zero. Open P&L is excluded.
- Average trade = mean net result. Average win / loss = mean winning net result divided
  by absolute mean losing net result. The ratio is unavailable without both outcomes.
- Average holding time uses complete entry-to-exit durations in UTC days, including time
  before the selected period. It is not clipped to the chart window.
- Best and worst trade are the maximum and minimum net closed results, not implied wins
  and losses when every trade has the same outcome.

The conventions agree with TradingView's [profit factor](https://www.tradingview.com/support/solutions/43000681698-profit-factor/)
and [performance gross profit](https://www.tradingview.com/support/solutions/43000681686-performance-gross-profit/)
references, with this fixture's fees applied explicitly. Forecasts, annualized risk estimates,
funding, stops, liquidation and intraday excursion metrics are not inferred from daily marks.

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

Ending equity is $30,501.93 = $29,463.93 cash + $1,038.00 unrealized P&L. All-time net closed
P&L is $4,479.93 and open entry fees are $16.00. Over 30 days, realized P&L is $2,495.57 across
26 closed trades and equity changes by $3,688.55.

## Boundaries and failure states

`apps/web/public/demo/portfolio-v1.json` is the single deterministic source of executions and
daily marks. The public asset contains no personal information. `features/portfolio/model.ts`
contains presentation-only projections. Runtime validation checks version, provenance,
chronology, bounded amounts, duplicate IDs, complete marks and positive equity. The catalog
accepts up to 32 uppercase alphanumeric symbols (1–12 characters), with the exact same keys and
positive bounded marks on every day. Every trade must refer to that catalog. The checked-in
fixture includes eight assets so the full small-multiples grid appears by default. Each of the
five added assets has four closed trades with matching daily marks and 0.05% fees per side.
Their mixed results include UNI with no closes in the last seven days, exercising flat-trend
dimming. The asset load is cancellable, with a 10-second deadline and 100 KB limit. Failure offers Retry loading;
an empty source offers Reload portfolio. Tests intercept the asset, without product debug controls.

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
