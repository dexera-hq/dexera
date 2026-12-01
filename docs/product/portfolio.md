# Portfolio and calculation conventions

Owner: Dexera maintainers | Reviewed: 2026-12-01

## Screen and source

`/dashboard/portfolio` requires an account and appears beside Terminal in the dashboard.
It shows the account's connected wallets and nothing before one is, locally as in production:
without a wallet the page asks for one. Local development differs only in the Demo wallet it adds to
the connect dialog, whose accounts read a simulated Hyperliquid
([below](#connected-wallets)).

The period selects 7 days, 30 days or all history. It changes performance, drawdown, realized
P&L, closed-trade statistics and history together. Current portfolio value, open positions
and their open P&L stay at the latest snapshot, as labeled. Search (asset or trade ID), side
and result filters compose and show a filtered net total. They do not change the performance figures.
Tables sort on underlying numbers/dates. Each trade opens an Arc drawer with its prices,
dates, size, gross result, fees and net result; closing it returns keyboard focus.

The screen keeps labels, dates, counts and fee context concise. Calculation explanations and
methodology live in this document, without a page footer or educational captions.
The page says when simulated figures are included.

## Trading journal

History offers History and Journal views. The Journal shows the account's saved reviews
across all linked wallets and dates; period and wallet history filters do not narrow it.
Search finds assets, trade IDs, notes or tags. Opening a closed trade offers private notes
and tags, with explicit save and confirmed deletion. Entries survive reload, and a saved
trade snapshot remains available after the venue's history rolls off. That snapshot is
captured by Rust when the review is created; subsequent note edits do not rewrite results.

An account can keep 200 entries with up to 2,000 Unicode characters and five unique tags
of 24 characters. Unsaved notes and uncommitted tag text require confirmation before the
drawer closes. Failed saves preserve the draft; a stale or uncertain write requires an
explicit discard and reload. Disconnecting a wallet deletes its reviews. Journal data
never grants trading authority or enters Era context. See the [plan](../plans/completed/trading-journal.md).
An asset's View trades action returns to History and focuses its filtered search, even
when the Journal view was selected.

## Connected wallets

[ADR 0018](../decisions/0018-read-only-wallets.md) says what is read and stored, the
[plan](../plans/completed/real-portfolio.md) how it is accounted for. On the page:

- Equity and P&L are Hyperliquid's own observations. Several wallets are added up on the days they
  all have; other days are dropped. A wallet that was never used or read is in no figure, and the
  page says when one was not read.
- Realized P&L on the curve is what happened by that day, with the fees and funding of trades still
  open. Statistics and assets count whole closed trades, so the two differ.
- Drawdown and percentage change are hidden when money moved in or out, or when that is unknown.
- A period that is not wholly covered has no totals that need the rest, and no asset panel. A trade
  whose opening was not read is partial: it is listed without a result and in no statistic.
- The newest 500 closed trades are listed. Statistics count all that are kept.
- Equity change adds transfers, funding and "other", what the venue's figure moved by beyond what was
  read. It is shown, not hidden in another movement.
- Under Equity change's total, the colored amount is Hyperliquid's P&L. Net deposits or withdrawals
  are a second, neutral amount, and the Transfers movement is neutral too: money in is no gain.
- `pnpm dev` adds a Demo wallet to the connect dialog. Its steps of that dialog can share several accounts, reject,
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

Performance switches between Equity, P&L, Realized P&L and Drawdown, each over the selected period
and from its first day. A metric that is not known for the whole period shows N/A and cannot be
chosen. Performance and the asset panels use the same Arc Line chart renderer, semantic strokes,
area fill, grid, crosshair dots and axis typography. Equity, P&L and Drawdown use Arc's bounded
monotone smoothing; Realized and asset P&L use steps. Both regions put their value axes on the
left. The panel adapts Arc's public Metrics dashboard preview: four value tabs with a sliding
underline and one chart. The Equity tab also shows its change over the period, where it is known.
Below a 640px panel width, the compact value tabs form a two-by-two grid; below 460px, the plot is
168px tall.

The header says Last X days for the actual elapsed duration. The chart has no repeated metric
heading. Its tooltip has two lines, a short month/day date and the selected day's value, in 12/16px
text with 8px vertical and 12px horizontal padding at every width. The accessible table and the
keyboard chart description retain the complete dates.

The other view selectors use the free Arc Segmented control: period, waterfall units,
asset order/scale, trade side/result and History/Journal. Its selection pill slides; arrow keys and Home/End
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

The Equity change waterfall goes from the opening equity through transfers, gross realized gains and
losses, funding, trading fees and "other" to the ending equity, always in that order; a movement
that is not known is left out, and what it would hold is in "other". `MOVEMENTS` in
`equity-movements.ts` names each once. The headline shows the closing account value and the period's
P&L, with the change in percent where no money came or went. One ratio, period fees divided by gross
realized gains, shows its formula in an Arc tooltip on hover, focus or tap. Fees include payments
for open trades, so it is an activity-cost ratio, not the fee rate of closed winners.

Selecting a movement lists its contributions, market by market for gains, losses, funding and fees.
USD / % of start changes the chart and the detail amounts together; percentages divide by opening
equity and require it to be positive. On desktop the chart fills the fixed-height contributor
region; below an 800px container it returns to 280px and stacks above the details. Balances and
transfers are gray: neither is a gain. The cropped, labeled axis has about 6% padding around the
observed levels, with a minimum range for flat data; its range is also available to assistive
technology. The axis gutter follows measured label widths, so ticks remain inside the chart. The
header uses a month/day range with its year (both years when crossing a year boundary).

At rest, all bars are opaque. Mouse hover previews a movement and fades the others to 28% opacity.
Leaving the chart immediately restores the pinned selection. Click or tap pins a bar, which stays
pinned when the period changes; arrow keys, Home and End select and focus it. A polite status, SVG
summary and clipped table retain exact values. Reduced motion updates immediately. Each row pairs a
contributor, its rolling amount and a thin track of its share of all absolute contributions. More
than six contributions show the top five and an Other markets aggregate; expanding it reveals the
rest and moves focus to the first of them. The caption and the list reserve their height across
movements, so previews never move the chart.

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

P&L and Name reorder stable panels with an animation. An asset says Flat, with a horizontal mark,
when every daily value in the selected window is unchanged. A zero-net round trip is not flat. The dim switch fades flat content while preserving labels and dividers. Hover,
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
divide by the whole portfolio's gross notional, preserving both sides of a hedge. Pairs with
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
references, with fees applied. Forecasts, annualized risk estimates, stops and intraday excursion metrics are not inferred from daily marks.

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
Scaled portfolio context is violet and dashed. Long/short labels and exposure use
green/red respectively, as requested on 2026-10-12. P&L color always follows its own result:
a profitable short has a red side label and a green P&L amount. Both light and dark themes
use Arc semantic tokens, while cards, controls and page backgrounds stay neutral.

## Calculation conventions (version 3)

- Amounts use integer cents, prices 8 decimal places, sizes 6. Checked i128 products and bounded
  i64 units reject overflow. All three cross the wire as decimal strings. The ledger keeps 8 decimal
  places, and a shown sum is rounded once, to the nearest cent.
- Long gross P&L = (exit or mark price − entry price) × size; short reverses it. A closed trade's net
  result is its gross result and funding less its fees.
- The opening observation is the last one at or before 7 or 30 days ago, or the first kept for all
  time. Closed trades satisfy `start < exit <= end`. Charts include both endpoints.
- Realized P&L on the curve counts gains, losses, funding and fees when they happen, as the
  movements do. Statistics and assets count whole closed trades when they close.
- Drawdown = `(equity − running peak) / running peak`. The peak starts at the period's opening
  equity. This daily, period-local measure does not capture intraday losses or earlier peaks.
- Wins have positive net P&L, losses negative net P&L. Flat trades stay in the win-rate
  denominator and neither average. Empty statistics say Not available, No wins or No losses.

## Boundaries and failure states

`portfolio::snapshot` turns the stored ledgers of an account into one response, each part in its own
module: `days`, `movements`, `trades`, `statistics` and `holdings`. The response carries `source`,
`observed_at_ms`, `available_from_ms` and `calculation_version`; everything in it arrives together,
and closed and filtered ids reference the same trades.

The browser uses generated runtime validators, formats values, draws charts and sorts tables.
Search waits 250 ms. Changing parameters cancels previous reads; obsolete responses cannot update
the view. An initial failure offers Retry loading. A later failure retains the last complete snapshot
with Retry. Session expiry redirects to login. No static fallback exists.

The archived `apps/api/tests/fixtures/portfolio-v1.json` is test-only: `tests/reference` makes a read
wallet of it, and `tests/portfolio_reference.rs` holds the accounting to figures calculated
independently of it. Browser visual scenarios use the native example `portfolio_fixture` to
calculate API responses from it; separate browser cases exercise the actual Rust Worker.
