# Portfolio and calculation conventions

Owner: Dexera maintainers | Reviewed: 2026-12-01

## Screen and source

`/dashboard/portfolio` requires an account and appears beside Terminal in the dashboard.
Locally it shows a deterministic USD perpetual simulation from the authenticated Rust API.
The same service supplies Era's Portfolio, Open positions and Latest trade attachments.
`PORTFOLIO_DATA=mock` is refused outside local configuration. Once a wallet is connected the page
shows that instead ([below](#connected-wallets)), and without either it asks for a wallet. The rest
of this document describes the screen and, where it names the simulation, the demo.

Every account has its own reproducible six-hour openings, deterministic 6–48-hour holding
periods, and 60 rolling days of available history. Positions are simulated; prices are real:
the terminal's Hyperliquid perpetuals (the market mock offline), with a mock-only USDC/USD
parity of 1. An execution is priced at the open of the hour it happens in, past daily marks the
same way, and the latest mark is the live price. Executions retain their IDs and historical
prices. The account opens with $25,000 at 00:00 UTC, 62 days before each day, and is replayed
to now without portfolio storage or background work: reads in one UTC day agree, and the
curve's level moves once a day by the results that left the replay. A snapshot is valued
when it is read, to five seconds. When Hyperliquid cannot be read, the last prices read stay in use and the toolbar
says "Delayed prices" with their time; with none read yet, simulated prices stand in and the
toolbar says so.

The period selects 7 days, 30 days or all history. It changes performance, drawdown, realized
P&L, closed-trade statistics and history together. Current portfolio value, open positions
and unrealized P&L stay at the latest snapshot, as labeled. Search (asset or trade ID), side
and result filters compose and show a filtered net total. They do not change the performance figures.
Tables sort on underlying numbers/dates. Each trade opens an Arc drawer with its prices,
dates, size, gross result, fees and net result; closing it returns keyboard focus.

The screen keeps labels, dates, counts and fee context concise. Calculation explanations and
demo methodology live in this document, without a page footer or educational captions. Trade
notes appear only when populated; the fixture has no placeholder notes.
The demo carries a Demo data badge beside the title and a notice: since 2026-12-01 the page can also
show real funds, which replaced the owner's earlier wish to omit the badge.

## Connected wallets

[ADR 0017](../decisions/0017-read-only-wallets.md) says what is read and stored, the
[plan](../plans/active/real-portfolio.md) how it is accounted for. On the page:

- Equity and P&L are Hyperliquid's own observations. Several wallets are added up on the days they
  all have; other days are dropped. A wallet that was never used or read is in no figure, and the
  page says when one was not read.
- Realized P&L on the curve is what happened by that day, with the fees and funding of trades still
  open. Statistics and assets count whole closed trades, so the two differ.
- Drawdown and percentage change are hidden when money moved in or out, or when that is unknown.
  There is no comparison with the previous period, per-asset change or open P&L history.
- A period that is not wholly covered has no totals that need the rest, and no asset panel. A trade
  whose opening was not read is partial: it is listed without a result and in no statistic.
- The newest 500 closed trades are listed. Statistics count all that are kept.
- Equity change adds transfers, funding and "other", what the venue's figure moved by beyond what was
  read. It is shown, not hidden in another movement.
- Under Equity change's total, the colored amount is Hyperliquid's P&L. Net deposits or withdrawals
  are a second, neutral amount, and the Transfers movement is neutral too: money in is no gain.
- `pnpm dev` adds a Demo wallet to the connect dialog. Its window can share several accounts, reject,
  stay locked or sign as another account, and the page says when simulated figures are included.
- "What this covers" ends the page, folded when every trade was read and open when there are gaps.
  It names the period read, differences from the venue, vaults, sub-accounts and what is excluded.

## Analytics and interaction

The persistent toolbar keeps the shared period selector, actual displayed date range, UTC
snapshot time and Overview / Positions / Analysis / History links available while scrolling.
The links move within the page without unmounting the charts or resetting their controls.
Performance comes first at full width, followed by current positions and open exposure.
Trading analysis groups compact closed-trade statistics, Equity change and asset performance;
filtered trade history closes the page. The redundant overview cards and their sparklines
remain removed. Current holdings explicitly use the latest snapshot across all dates, while
analysis and history show their selected period. History search, side and result filters
remain local to history. An asset's View trades action scrolls to history and focuses its
search field below the toolbar.

The toolbar keeps updating/reconnecting/failure status and Retry in view. During a period
change the selected control can reflect the requested period, but the visible date range and
section labels continue to describe the last successful snapshot until the new one arrives.
Snapshot timestamps are not announced on every update.

Performance switches between Equity, Realized P&L, Unrealized P&L and Drawdown.
All four charts use the selected period and support keyboard date selection.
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
has no repeated metric heading. Its tooltip has two lines: a short month/day date and the selected day's value. With Compare
enabled it adds the previous displayed day's value followed by previous. The
first observation has no preceding point in this series and shows N/A previous. The compact tooltip uses
12/16/12px text with 8px vertical and 12px horizontal padding at every width. The accessible table
and keyboard chart description retain the complete dates and comparison values.

The six other view selectors use the free Arc Segmented control: period, waterfall units,
asset order/scale and trade side/result. Its selection pill slides; arrow keys and Home/End
select and focus an option, and overflow scrolls inside the control. A feature-owned class
restores Arc's native 1.125rem control radius, 44px overall height and neutral dark contrasts
within Portfolio's otherwise compact theme.
Performance deliberately retains its value tabs at the owner's request.

Closed trade stats pairs the free Arc Donut chart with rolling counters for win rate,
profit factor, average trade, payoff and average wins/losses. The donut uses trade counts,
with gains, losses and flat outcomes in that fixed order. The native synchronized legend
retains all three counts and percentages even when one is zero; a zero count has no fabricated
arc. The native ring size, thickness and rolling center are preserved. Hovering a row or arc
previews its count/share in the center; click/tap pins it, and keyboard focus follows the same
path. `legendAction="select"` keeps inspection from hiding outcomes or changing the denominator.
The center shows the total closed count at rest. Empty periods keep the three zero counts,
an empty ring and unavailable metrics. Best/worst trade and holding time remain secondary
details. These are presentation changes over the existing Rust statistics.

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
track. Long trade IDs truncate with an ellipsis on one detail line; Long/Short stays visible,
and the full ID remains in the text and trade drawer. Track widths use absolute contribution magnitudes, including mixed-sign unrealized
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
period and history filters. Gross notional is long plus short notional; net notional is long
minus short. Rust aggregates open positions into actual instrument pairs (for example
BTC-PERP), in alphabetical order, with exact long, short, gross and net amounts. Pair shares
divide by the whole portfolio's gross notional, preserving both sides of a hedge. The API
keeps its existing totals and asset breakdown alongside `PortfolioExposure.pairs`. Pairs with
zero gross after rounding are omitted. This is not asset allocation, margin, leverage or a
measure of maximum loss.

The sunburst initially shows pairs inside and their long/short shares outside. Clicking a pair,
its legend row or either outer sector expands that pair's sides into the available ring.
The centre and All pairs breadcrumb return to the overview. A side can be inspected without
another navigation level or opening a position. The compact gross/net/long/short summary
follows the selected level, never hover. Pair colours stay tied to instrument ids; long uses
the portfolio gain token and short its loss token. The chart is at most 340px wide; its legend
sits beside it at 640px of panel content width and below it otherwise.

Hover synchronizes sectors and legend, dims unrelated branches and previews the amount at the
centre. A compact tooltip shows the full pair/side path, exact USD, and shares of parent and
portfolio gross. Leaving hover restores the selected level; clicking a side retains its
inspection for touch. Zero sides remain in the legend without fabricated sectors. Small arc
labels disappear when they do not fit; the legend and accessible table retain every amount.
No positive gross exposure shows No open positions.

Left/Right and Home/End inspect siblings, Down enters a pair's sides, and Up returns a level.
Enter/Space selects; Escape/Backspace returns to all pairs. Legend buttons also accept native
keyboard activation. Exact inspection values are announced politely. Live snapshots and
period/filter changes retain the selected pair, including during reconnection with the last
snapshot visible. When a pair disappears, the chart returns to all pairs. Stable SVG elements
interpolate angles and radii from their current frame, allowing interrupted zoom/return;
the Arc counter rolls the central amount and Motion animates labels and breadcrumbs.
Reduced motion sets geometry and digits directly without travel or blur.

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

## Calculation conventions (Rust version 1)

- Initial cash is $25,000.00. Positions are linear USD perpetuals. No transfers, funding,
  partial fills, slippage, liquidation or margin requirements are modeled. Leverage and
  buying power are not displayed.
- Amounts use integer cents, prices 8 decimal places, sizes 6. Checked i128 products and
  bounded i64 units reject overflow. All three cross the wire as decimal strings. Each marked
  P&L rounds to cents, ties away from zero. Averages retain nearest-cent, ties-toward-positive
  infinity behavior; rates use unrounded ratios.
- Long gross P&L = (exit or mark price − entry price) × size. Short gross P&L reverses that
  difference. A closed trade's net result subtracts both recorded fees, once.
- Cash = opening checkpoint − entry fees paid after it + gross exits − exit fees paid after it.
  The checkpoint already includes every payment at or before the first observation. Unrealized P&L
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

## Boundaries and failure states

Rust's `PortfolioData` port supplies normalized records to the calculation service. Records
are bounded and validated for chronology, unique IDs, complete marks, positive equity and
safe amounts. The response carries `source`, `observed_at_ms`, `available_from_ms` and
`calculation_version`. Current and previous curves, statistics, positions, exposure, asset
series and waterfall contributions arrive together; closed and filtered IDs reference the
same trade details. `all` means the available provider history (60 days for this mock).

The browser uses generated runtime validators, formats values, draws charts and sorts tables.
Search waits 250 ms. Changing parameters cancels previous reads; obsolete responses
cannot update the view. An initial failure offers Retry loading, an empty source Reload
portfolio. A later failure retains the last complete snapshot with Retry. Session expiry redirects to login. No static fallback exists.

The archived `apps/api/tests/fixtures/portfolio-v1.json` is test-only. Its reference ending equity
is $30,501.93 = $29,463.93 cash + $1,038.00 unrealized P&L. Golden values preserve the original
25-test baseline while the business assertions now run in Rust. Browser visual scenarios use
the native test example `portfolio_fixture` to calculate API responses from this reference;
separate browser cases exercise the actual Rust Worker, live updates and recovery.

The demo has no transfers, funding, partial closes, margin or liquidation. The API's current fixed-point scales and valuation grid are versioned,
not a claim that every future market can be represented without extending them.
See the [execution plan](../plans/completed/portfolio-rust.md) for current validation evidence.
