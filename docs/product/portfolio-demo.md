# Portfolio demonstration

Owner: Dexera maintainers | Reviewed: 2026-10-13

## Screen and source

`/dashboard/portfolio` requires an account and appears beside Terminal in the dashboard.
It shows a fictional USD perpetual portfolio, fixed at 00:00 UTC on
October 11, 2026. Its 61 daily observations start on August 12. There are 38 closed trades
across BTC, ETH, SOL, BNB, AAVE, AVAX, LINK and UNI, and three open positions.
No wallet, DEX or real balances are connected.

The period selects 7 days, 30 days or all history. It changes performance, drawdown, realized
P&L, closed-trade statistics and history together. Current portfolio value, open positions
and unrealized P&L stay at the latest snapshot, as labeled. Search (asset or trade ID), side
and result filters compose and show a filtered net total. They do not change the performance figures.
Tables sort on underlying numbers/dates. Each trade opens an Arc drawer with its prices,
dates, size, gross result, fees and net result; closing it returns keyboard focus.

The screen keeps labels, dates, counts and fee context concise. Calculation explanations and
demo methodology live in this document, without a page footer or educational captions. Trade
notes appear only when populated; the fixture has no placeholder notes.
The owner's requested presentation omits the Demo data badge and trade-detail label.

## Analytics and interaction

The date range and shared period selector lead directly into Performance and trade statistics.
The redundant overview cards and their sparklines were removed at the owner's request.
Performance switches between Equity, Realized P&L, Unrealized P&L and Drawdown while keeping the
trade statistics visible. All four charts use the selected period and support keyboard date selection.
Performance and the asset panels use the same Arc Line chart renderer, semantic strokes, area
fill, grid, crosshair dots and axis typography. Equity, Unrealized and Drawdown use Arc's
bounded monotone smoothing; Realized and asset P&L use steps at closing dates. The violet
portfolio reference in asset panels is smooth. Both regions put their value axes on the left.
Realized P&L starts at zero at the period boundary and accumulates closed results after fees;
unrealized P&L shows each daily snapshot's open marked result. Dollar axes and tooltips remain
separate from drawdown percentages. The Performance panel adapts Arc's public Metrics dashboard
preview: four interactive value tabs with a sliding underline and one chart with an optional
comparison. The Equity tab shows current equity and its selected-window return. Realized P&L shows period
net results; Unrealized P&L shows the latest open result. Their secondary changes compare the
current result with the immediately preceding complete window using
`(current - previous) / abs(previous) * 100`. Negative references retain the direction of an
improvement. Zero or absent references show N/A. Drawdown shows its latest value and the
change from the preceding window's ending drawdown in percentage points; recovery is green.
Zero changes remain neutral, with a horizontal mark. Below a 640px panel width, the compact
value tabs form a two-by-two grid; below 460px, the plot is 168px tall.

The header says Last X days for the actual elapsed duration, with Compare beside it. The chart
has no repeated metric heading. Its tooltip has exactly three lines: a short month/day date,
the selected day's value, then the previous displayed day's value followed by previous. The
first observation has no preceding point in this series and shows N/A previous. This daily
readout stays the same when the previous-period comparison is enabled. The compact tooltip uses
14/18/14px text with 8px vertical and 12px horizontal padding at every width. The accessible table
and keyboard chart description retain the complete dates and comparison values.

The six other view selectors use the free Arc Segmented control: period, waterfall units,
asset order/scale and trade side/result. Its selection pill slides; arrow keys and Home/End
select and focus an option, and overflow scrolls inside the control. A feature-owned class
restores Arc's native 1.125rem control radius, 44px overall height and neutral dark contrasts
within Portfolio's otherwise compact theme.
Performance deliberately retains its value tabs at the owner's request.

Compare overlays the immediately preceding complete 7- or 30-day window as a dashed line,
aligned by elapsed day. Both dates remain in the accessible chart description and both ranges in its legend; the
visual tooltip continues to compare adjacent days.
Equity compares absolute account values; Unrealized compares daily open marked results.
Each period's Realized curve starts at zero and each Drawdown curve starts from its own peak.
The boundary observation is shared, but a trade closing on it belongs only to the previous
period. Compare is disabled for all history or fewer than two full windows, with a short
explanation. No missing prior values are filled with zero.

The Equity change waterfall explains opening equity, gross realized gains, change in unrealized
P&L, gross realized losses, fees paid during the period, and ending equity. This order stays
stable when unrealized change is negative; its signed value and color reflect that loss.
The headline shows
closing account value and its absolute/percentage change. Two contextual ratios replace the
repeated movement totals: paid period fees divided by gross realized gains, and the change in
unrealized P&L divided by positive net equity growth. Fees include payments for open trades,
so this is an activity-cost ratio, not the fee rate of closed winners. Without gross realized
gains, the fee ratio is unavailable; with flat or declining equity, the latent share is
unavailable. Each missing ratio has a short explanation; available ratios show only their label and value. The two labels expose only calculation formulas
through Arc tooltips on hover or keyboard focus. Click or tap toggles
the same tooltip, matching Performance's raised surface, border, shadow, corners and compact
padding. The formulas use 14px foreground text in both themes.
The period, ending-equity label and ratio labels use the shared 14px text size; ratio values
retain their 18px size on phones. Valid shares can be negative or exceed
100% when movements offset each other; they are not clamped. Selecting
an endpoint breaks it down into cash and open P&L; selecting a movement lists its contributions.
The shared period filter morphs the existing bars, connectors and labels, while totals roll and
contributor rows reorder. USD / % of start changes the chart and right-hand
detail amounts together, including the total, each contribution, endpoint components and Other
trades. The two contextual ratios keep their own denominators in either chart unit. Chart and detail percentages divide by opening equity, not by the selected movement. The headline
retains the dollar account value and dollar/percentage change; percentages require positive
opening equity. On desktop the chart fills the fixed-height contributor region; below an 800px container
it returns to 280px and stacks above the details. Starting/ending bars and corresponding
neutral detail values, markers and cash tracks are gray. The cropped, labeled axis has about
6% padding around the observed levels, with a minimum range for flat data; rounded ticks
stay inside these bounds rather than expanding them. This makes small movements readable alongside
account totals; its range is also available to assistive technology. Solid horizontal guides
use the same border contrast as Performance. The axis gutter follows measured label widths,
including percentage units and font changes, so ticks remain inside the chart.
The visible instructional
caption is omitted. The header uses a month/day range with its year (both years when crossing
a year boundary), and a semantic direction arrow accompanies the rolling change amount and percentage.

At rest, all bars are opaque. Mouse hover previews a movement, shows a gliding column highlight
and keeps the hovered bar opaque while the others fade to 28% opacity; their amount labels also
fade. Leaving the chart restores full opacity, hides the hover background and immediately
restores the pinned selection in the contributor panel, including when entering the list on
the right. Hover never changes the pinned selection. Click/tap pins a bar; arrow keys, Home and End select and focus it. A polite
status, SVG summary and clipped table retain exact values. Reduced motion updates immediately.
A single bar-width indicator slides above the selected movement's caption. The detail panel
aligns its colored marker, movement title and rolling total on one line, with a count beneath.
Rows pair a contributor and rolling amount, secondary trade details and a thin proportional
track. Track widths use absolute contribution magnitudes, including mixed-sign unrealized
changes, so they sum to 100% without division by a zero net result. Amounts remain signed.
More than six contributions show the top five plus an Other trades aggregate; expanding it
reveals every remaining trade and moves focus to the first revealed row. Expanded lists scroll.
The list reserves six rows of height across movements, and exiting rows leave normal layout
while fading. Rapid previews therefore keep both the block height and chart position stable.
Long or expanded content scrolls inside this reserved area.
Below an 800px container the detail panel stacks; narrow charts use shorter captions and show
amounts on endpoints and the highlighted movement to prevent label collisions. Closed-trade
contributors open the existing drawer and receive focus on close; open-position contributions
and endpoint balances are non-interactive rows. No funding or transfer rows are invented.

Realized gains/losses are grouped by gross sign because fees have their own movement. Zero-gross
trades add no gains/losses contribution. A gross winner made net-negative by fees remains in gains.
Fees use `start < payment <= end` for each entry/exit, including entries for still-open positions; closed-trade lifetime fees in
trade statistics intentionally differ. Unrealized change is ending minus opening latent, so
closing a position releases its opening latent instead of counting it twice. Every movement's
contributors reconcile exactly, and the complete bridge reconciles to ending equity.

Asset charts adapt the public Arc Small multiples preview. Membership automatically selects
up to eight assets by closed-trade count in the selected window, breaking ties alphabetically.
Assets with no closed trades are excluded. No eligible assets shows an empty state; fewer
than eight shows only those assets. Display sorting does not change membership. Sorting and
scale controls sit beside Dim flat trends on the title row, wrapping below when needed. Four columns fit wide containers;
phones show two, with labels and controls wrapping.

Each curve shows cumulative net realized P&L, starting at zero at the period boundary and
stepping on closing dates. Independent scales are the default so each asset's variations stay
visible. Shared scales compare size; independent scales compare shape.
Lines, areas, dots and axis labels spring together when scales change. The dashed portfolio
line uses its own scale and includes all assets, even those not selected, as does the Total
readout. It is context for the overall shape, not another amount on the asset's y axis.

P&L, Change % and Name reorder stable panels with an animation. Change % uses the entire
selected window's net result versus the preceding complete window, with the same signed
relative-change convention as Performance. Missing/zero references show N/A and sort last.
Under an asset, the indicator is a direction arrow and percentage followed by `vs previous X days`
for the actual window length, or just a horizontal mark
and Flat when every daily value in the selected window is unchanged. A zero-net round trip
is not flat. The dim switch fades flat content while preserving labels and dividers. Hover,
touch tap/drag and one keyboard cursor read all visible assets together. During inspection,
Latest becomes x of y, with observations numbered from one, including the initial boundary:
31 observations for 30 days, eight for seven days.
Mouse hover keeps the active panel's chart and readings fully opaque and fades the others to
28%, matching the Equity change waterfall. Leaving restores the flat-trend setting (28% for
flat content when enabled). Trade actions stay opaque; touch does not latch hover dimming.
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

## Reading colors

Positive monetary results are green, negative results red, zero and unavailable results
neutral. This applies to Performance change indicators, asset readings, statistics, tables
and trade details. Performance's four main amounts remain neutral in either theme.
Signs and descriptive labels remain present. Fees are red in the equity waterfall and trade details because they reduce equity. Best/worst trade colors use the actual result, so a losing best
trade stays red and a winning worst trade stays green.

Equity is blue because a positive account balance does not imply a profit. The period change
beside it carries the gain/loss color. P&L lines use the latest result in the
selected range; their whole-curve color summarizes that ending result, not the sign of every
historical point. Asset hover readings independently color the amount at the selected date.
Drawdown is red when the range includes a loss from peak and neutral if it is entirely zero.
Previous periods and scaled portfolio context are violet and dashed. Long/short labels and exposure use
green/red respectively, as requested on 2026-10-12. P&L color always follows its own result:
a profitable short has a red side label and a green P&L amount. Both light and dark themes
use Arc semantic tokens, while cards, controls and page backgrounds stay neutral.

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
