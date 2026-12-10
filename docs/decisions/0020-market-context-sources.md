# ADR 0020: Market context sources: positioning, seasonality, the calendar and an outlook

Owner: Dexera maintainers | Reviewed: 2026-12-09

Status: accepted on 2026-12-08 by the owner's request for Intelligence's second phase: sources
beyond news, starting with futures positioning and seasonality, then the best one or two more from
a survey, each behind the source abstraction of [ADR 0019](0019-news-ingestion.md). Resolves the
"More intelligence sources" row of [open decisions](open.md) for these sources. It grants no
execution authority: everything here is untrusted context, never a trading signal. Amended on
2026-12-09 by the owner's decisions on crediting, the ECB and BoJ calendars, the combined lean and
funding history ([phase three](#phase-three-2026-12-09)).

## Context

News says what happened. A trader also wants to know where the crowd stands, how a market usually
behaves at this time of year, how restless it is now, and what is scheduled. The owner asked for
Commitments of Traders positioning and seasonality first, mapped to Hyperliquid's markets, then
the most useful further sources, all on Cloudflare's free plan (about 10 ms of CPU, 50 subrequests
and 50 D1 queries an invocation, 100,000 D1 rows written a day for the account), with no paid
service and no model. The page presents everything as Dexera's own Intelligence and names no
provider. A source whose terms require attribution is either excluded or raised to the owner.

## Survey

Each candidate was judged on what it adds to a perpetuals trader's decision, whether its terms let
Dexera keep and show derived figures without attribution, its cost, and its budget.

| Candidate                                                    | Value                                               | Terms and cost                                                                                    | Verdict                      |
| ------------------------------------------------------------ | --------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------- |
| CFTC Commitments of Traders (TFF and Disaggregated)          | Crowding of large speculators, weekly, three years  | US government work, public domain. The CFTC asks to be acknowledged, it does not require it. Free | **Built** (positioning)      |
| Seasonality and volatility from Dexera's candles             | Usual behaviour by month, weekday, hour, vol regime | Derived from Hyperliquid candles Dexera already serves (ADR 0011). Free                           | **Built** (statistics)       |
| Published schedules: Fed meetings, CPI, jobs, CoT releases   | What is coming and when, in the reader's time       | Fed and BLS dates are public domain facts. Expiries are computed from exchange rules. Free        | **Built** (calendar)         |
| ECB and BoJ meeting calendars                                | Two more rate decisions                             | Their terms ask reusers to cite them as the source. The owner chose to show them without credit   | **Built** (phase three)      |
| Funding and open interest history across Hyperliquid markets | Leverage build up, crowding on the venue itself     | Dexera's market data provider (ADR 0011). Free                                                    | **Built** (funding, phase 3) |
| Options implied volatility and skew                          | The market's own expectation of moves               | Exchange public APIs. Terms of reuse to check before use                                          | Future                       |
| Stablecoin supply and exchange flows                         | Liquidity entering or leaving crypto                | Open aggregators. Licence and attribution to check                                                | Future                       |
| Spot ETF flows                                               | Institutional demand for BTC and ETH                | Published per issuer. Aggregators are scraped pages with unclear terms                            | Future, from issuers only    |
| Rates and the dollar series (yields, DXY)                    | Macro backdrop                                      | Some series are third-party copyright and require attribution                                     | Future, series by series     |
| Pipelines, flights, shipping                                 | Physical commodity flows                            | Mostly paid feeds. Little bearing on the perpetuals Dexera lists                                  | Not now                      |
| Search and social trends                                     | Retail attention                                    | No official free API; scraping is out                                                             | Not now                      |

## Decision

**One source model for every kind.** `SourceDescriptor` (ADR 0019) now describes any source: its
`SourceId`, name, home URL and `Licence` (the terms and a note people read). Every source is
listed once in `source::SOURCES`, which a test holds to `SourceId`. Feed-only details moved to
`FeedSource`: the `FeedId` articles carry on the wire, the `StoredField`s kept, whether rewriting
is allowed, the feed URL and hosts. Each kind runs on its own schedule (the news cron, or slots of
the market cron below), so a descriptor carries no cadence. Every source keeps its state in one
table (`news_sources` became `intel_sources`, with `day_articles` renamed `day_items` and a
`cursor` for how far it has read, typed per kind by `source::Cursor`: the latest report date for
positioning, the market computed last for statistics). Fetching is one
`SourceTransport::get` for every fetched kind (`intelligence::fetch`): one conditional GET with an
`Accept` per kind, a timeout, no redirects and a byte cap. There is no compatibility layer: the
news types were renamed in place.

**Positioning** (`intelligence::positioning`, reports). Two sources, one per report
family: `cftc_financial` reads the Traders in Financial Futures dataset (`gpe5-46if`) for Bitcoin,
Ether, Solana, XRP, the S&P 500, the Nasdaq 100, the dollar index, the 10 year Treasury and VIX
futures. `cftc_commodities` reads the Disaggregated dataset (`72hh-3qpy`) for gold, silver and
crude oil. Both come from the CFTC's public reporting API (Socrata JSON). A `CotMarket` stands for
a Dexera perpetual where one exists (BTC, ETH, SOL, XRP, and gold as PAXG). The rest are context
for every market. A row keeps the report date, open interest and each group's long and short as
JSON in the family's order (`cot_reports`). The speculators are leveraged funds or managed money.
Reads compute the rest from the stored weeks: nets, weekly changes, the speculators' net against
its last 156 weeks (percentile and z-score), crowding (from the 90th percentile crowded, from the
65th leaning), how many weeks it has moved one way, and staleness after 14 days. One rule says
when a report comes out (`positioning::release_of`): the Friday after its Tuesday at 15:30 New
York time, or the Monday after when that Friday is a fixed federal holiday, as observed. The
ingester, the summaries' release times, reads as of a past day and the calendar all use it. A run
reads only once a report is out, asks for the weeks after the latest stored, oldest first, at most
300 rows (100 until Workers Paid, ADR 0022), and writes them with the state in one batch. A
report dated any day of the expected week counts, since a holiday can move it off Tuesday. When
only that report is missing six hours after it was due, it is late, and a run asks for it every
six hours rather than every hour. Every
field is checked as read: an unknown market, a date that is not a report day, or a figure out of
range is counted and skipped. `POSITIONING` (`cftc`, `mock` locally, or unset) selects the source.
`mock::positioning` answers the same queries offline with made-up weeks.

**Statistics** (`intelligence::stats`, candles, model `stats-1`). One tracked market a run,
in turn, from the configured market data provider (so the mock computes them too): up to 1,500
daily candles and 2,000 hourly. It computes returns by calendar month and
weekday (average, median, share and exact count of up periods), by UTC hour, the typical path of a year and this
year's, the next four weeks in past years, 7, 30 and 90 day realized volatility and the 30 day
one's percentile in its year (`VolRegime`: compressed under the 20th, elevated from the 80th,
extreme from the 95th) and the year's range. One row per
market is replaced each time (`intel_market_stats`). A market the provider cannot read keeps its
last statistics and the next run moves on. Statistics older than three days are served as stale.

**Calendar** (`intelligence::calendar`, a schedule). No request and no storage. Fed rate
decisions, US CPI and jobs releases are kept in code from their published schedules through
November 2027 (`PUBLISHED_UNTIL`, which every published date stays before), weekly positioning
releases from `release_of` (it matches every date the CFTC published, through
`POSITIONING_PUBLISHED_UNTIL`, and later ones are marked expected), and monthly crypto options and
futures expiries computed from their rules. Times are civil times in New York, London or UTC
(`clock::Zone`). Each event has an importance, notes (with projections, quarterly, moved for a
holiday) and the markets it usually moves, derived rather than listed: US data and rates move the
markets the news rules treat as risk assets or havens (`lexicon::MacroRole`), positioning releases
move the markets positioning stands for, and expiries bitcoin and ether. A rate decision is
expected until the meeting before it has taken place. A read covers at most 92 days.

**Outlook** (`intelligence::outlook`, model `context-1`). The market-impact model's second stage:
for each tracked market it puts the last day's news impact beside positioning, the current month's
season and the weeks ahead,
volatility and events in the next 72 hours. Each rule is a factor with a direction, a strength
and a typed reason the page words (crowded long, seasonally weak, volatility compressed and so on).
Crowding reads contrarian. Confidence is capped at 60. It is labelled as Dexera's reading and
nothing trades on it.

**Scheduling.** The free plan allowed few cron triggers (Workers Paid allows 1,000 an account, and
the slots stay: ADR 0022), so the context sources take minutes of the
existing per-minute market cron (`intelligence::slots`): minute 3 runs the financial positioning
family, minute 33 the commodities family, minutes 13, 23, 43 and 53 the next market's statistics,
and every other minute the market ingester, as before. Each run is an invocation of its own, so it
never shares CPU with another. Statistics come round 96 times a day for 73 tracked markets, so
each market is recomputed about daily.

**Routes** (session required, `read` limit each): `GET /v1/intelligence/positioning` (every
market's summary), `GET /v1/intelligence/positioning/{market}` (156 weeks of each group's net),
both taking `as_of_ms` to read the weeks released by a past day as they stood then,
`GET /v1/intelligence/seasonality/{instrument}` (404 `unknown_market` when not computed yet),
`GET /v1/intelligence/calendar?start_ms&end_ms` and `GET /v1/intelligence/outlook`. Positioning
and statistics are the same for everyone, so each isolate keeps them `CONTEXT_TTL` (10 minutes,
through one `cache::Kept`, which keeps no empty read, so a source's first rows show at once), and
the outlook five, or 30 seconds when a source was missing from it.
The seasonality route serves the statistics with whether they are stale, which the API decides
as it does for positioning. The outlook's news and each market's news pulse are one
`ImpactTally`. A 503 is `unavailable`.

**Retention.** The daily cron deletes positioning weeks older than 160 weeks. Statistics replace
themselves and the calendar stores nothing.

**Page.** Intelligence gains Positioning, Seasonality and Calendar tabs, and each card on Markets
opens a dialog with its outlook. The day picker applies to every tab: Positioning reads as of the
day, Seasonality reads the day's month, weekday and week, and Calendar may look up to a year ahead.
The page never names a provider.

## Budget on the free plan

Since 2026-12-09 these figures read against [the budgets](../engineering/deployment.md#plan-and-budgets)
of Workers Paid ([ADR 0022](0022-workers-paid.md)); the CPU over 10 ms noted below is no longer cut.

| Measure            | Positioning (per family)                                                                       | Statistics                                                     | Calendar, outlook             |
| ------------------ | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------- |
| Runs a day         | 24, of which one or two a week fetch                                                           | 96                                                             | On read                       |
| Rows written a day | Typical: one per market a week plus a state row when it fetched. Cap: 1,500 weeks + 24 = 1,524 | 2 a run: 192                                                   | None                          |
| Rows read          | A run: 1. A read: every market's 160 weeks (about 1,900) once per isolate per 10 minutes       | A run: 1. A read: 73 rows per isolate per 10 minutes           | Outlook: the overview's reads |
| Subrequests        | 0, or 1 when a report is due                                                                   | 2 to the market data provider                                  | 0                             |
| D1 statements      | 1 to 2                                                                                         | 2                                                              | Cached reads                  |
| CPU a run (native) | 0.14 ms to parse 100 rows (48 KB)                                                              | 0.4 ms to compute, plus about 0.6 ms per 1,500 candles of JSON | Microseconds                  |

The 1,500 a day cap lets a first fill of the largest family (nine markets over 160 weeks, 1,440
rows) land in one day. Worst case for every scheduled job: market ingester 1,296 runs × 30 = 38,880,
news 6,588, positioning 2 × 1,524 = 3,048, statistics 192, so 48,708 of the 50,000
`tests/write_budget.rs` allows them. The statistics run is the heaviest in CPU: about 2 ms natively
for two candle documents and the computation, so a few ms in the Worker. Production's
`stats_computed` and `positioning_ingested` logs confirm it.

## Licences

- **CFTC.** US government data in the public domain. Dexera keeps the figures and computes the
  rest. The CFTC asks users to acknowledge it as the source but does not require it, so the page
  shows the figures as Dexera's Intelligence. The owner decided on 2026-12-09 not to credit it, like
  the news.
- **Fed and BLS schedules.** Public domain facts, kept as dates only.
- **Exchange expiries.** Computed from published contract rules. No data is copied.
- **ECB and BoJ calendars.** Their reuse terms ask for the source to be cited. The owner decided on
  2026-12-09 to read their pages and show the dates without credit (phase three).
- **Funding history.** Read from Hyperliquid under ADR 0011's terms, like the candles.
- **Statistics.** Derived from Hyperliquid candles under ADR 0011's terms.

## Alternatives

- **A cron trigger per source.** The free plan's trigger count is small and the per-minute cron
  already exists. Its minutes are enough.
- **Store derived positioning.** Nets and percentiles are cheap to compute from a few thousand
  rows and stay correct when the window changes.
- **Precompute every market's statistics in one run.** 73 markets × 2 requests exceeds the 50
  subrequests of an invocation.
- **Fetch calendars from feeds.** Fed and BLS publish a year ahead. Code changes once a year cost
  less than a parser and a fetch, and nothing breaks when a page moves.
- **Correlation and beta with Bitcoin.** Computed at first, then dropped: it told a trader little
  beside the market's own figures and cost a third candle request a run.
- **A model for the outlook.** No paid service. Explained rules come first, and a model plugs in
  behind the same seam later.

## Consequences

- Each perpetual's card on Markets shows what news, positioning, the season, volatility and the
  calendar say, with the reason for each.
- Positioning is weekly and lags three days. Seasonality on short histories is thin. The page says
  how many years stand behind each figure and marks stale data.
- The published schedules end on 2027-12-01 and must be extended in code once the next year's dates
  are out (`PUBLISHED_UNTIL`).
- Open for the owner: the remaining future sources above. Crediting, the bank calendars and the
  combined lean were decided in phase three.

## Phase three (2026-12-09)

The owner decided four things on 2026-12-09.

1. **Positioning stays uncredited**, like the news. The CFTC asks for acknowledgement and does not
   require it.
2. **ECB and BoJ meeting dates are shown, with no credit.** The owner first asked for them to be
   kept in code, then decided that Dexera reads each bank's published page regardless, since a
   credit adds nothing for a meeting date, which is a public fact. Their terms still ask for the
   source to be cited, and Dexera knowingly does not.
3. **A lean per market is shown** on Markets and wherever the per-market outlook appears, from the
   outlook's existing rules plus funding, with its direction, confidence and every factor with its
   weight. The copy states what the factors add up to ("Leans up"), never an instruction. Risk
   controls come later, as there are no users yet. **Revisit when trading or risk controls arrive**:
   before any order path exists, decide whether the lean may appear beside order entry at all, and
   keep it out of every execution input regardless.
4. **Funding history is the next source**, the first of the ranked future sources.

**Funding** (`intelligence::funding`, model `funding-1`). A source of kind `funding` read from the
market data provider through a new `MarketData::funding_history` (Hyperliquid's `fundingHistory`,
at most 500 settlements a request, and `mock::market` in development). One tracked market a run, in
turn, on six minutes an hour of the market cron (8, 18, 28, 38, 48, 58), so each of the 73 markets
is read about every 12 hours. A run asks for the hours after the latest stored (the latest 500 on a
first run) and, until 90 days are held, the 500 before the first stored: the first visit holds about
42 days and the fourth all 90. It also reads eight daily candles for the week's price change. Each
settlement is checked (finite, at most 4% an hour, inside the hours asked for, not ahead of now)
and a bad one is counted and left out, which marks the run partial. A market's hourly rates (at most
2,160, about 25 to 50 KB of JSON) and its summary are one row of `intel_funding`, replaced each run,
in separate columns so the overview and the outlook read summaries only. The summary holds the
latest rate and its annualized figure, the 7, 30 and 90 day mean, extremes, percentile of the latest
(ties count half, so a rate that never moves sits at the 50th) and share of hours longs paid, the
current streak of one sign, crowding (`Crowding`, shared with positioning: crowded long from the
95th percentile of 90 days and 30% a year, long from the 80th and 15%, crowded short from the 5th and
-10%, short from the 20th below zero, read only with a week of history), the last week's mean
against the month's, and whether that trend runs against a price move of 3% or more (two points of
annualized funding). A market with no settlement stored for 36 hours is stale. Routes, each `read`
limit: `GET /v1/intelligence/funding` (summaries, kept per isolate for `CONTEXT_TTL`) and
`GET /v1/intelligence/funding/{instrument}` (the hourly series as annualized percentages). A
provider that cannot be read leaves what was stored. Nothing is deleted: a run replaces its
market's row and drops hours older than 90 days.

**Bank meetings** (`intelligence::meetings`). One source per bank (`ecb`, `boj`), each with a slot
an hour (minutes 7 and 37) that reads only when a day has passed since the last healthy read, or
six hours since a failed one: a conditional GET of the bank's page, a strict reader for its marks
(`meetings::page`), and one `intel_meetings` row per bank holding its decisions from today on as
the page lists them beside the past year already known. The ECB's decision is the second day of a
monetary policy meeting at 14:15 Frankfurt time, with projections in March, June, September and
December; the BoJ's the last day of its meeting, about noon in Tokyo (the event says its time is
approximate), with projections when it releases an Outlook Report. A page that cannot be read, is
oversized or holds no meeting keeps what was stored. `MEETINGS` (`banks`, `mock` locally, or unset)
selects the source. The calendar route reads the stored meetings (`MeetingServices`, kept for
`CONTEXT_TTL`), tags each rate decision with its `bank`, and says `partial` when they could not be
read. Both banks' decisions are of medium importance and move the markets the news rules treat as
risk assets or havens, so they count as catalysts in the outlook.

**The lean** (`outlook`, model `context-2`). Each factor now carries its `weight`, its strength
signed by its direction (0 for one that says how much, not which way), and each market its `score`,
their sum. Funding adds four factors: crowded long (down) and crowded short (up), low, medium after
three days of the same sign, and funding falling while the price rises (up, low) or rising while it
falls (down, low). The lean, confidence and cap are unchanged. The outlook is read by the page and
nothing else, and no order or execution path may import it.

**Scheduling.** Fourteen minutes an hour now go to context sources, each in an invocation of its
own: per-run CPU of the market ingester and of every earlier source is unchanged, but the ingester
runs 46 minutes an hour instead of 54 (1,104 runs a day instead of 1,296), still about three times
what it needs. A production measurement of CPU per job taken before this change counts ingester
runs at the old cadence.

### Budget of phase three

| Measure            | Funding (per run)                                                              | Meetings (per bank)                                     |
| ------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------- |
| Runs a day         | 144 (each market about twice a day)                                            | 24 slots, of which one reads (four while it fails)      |
| Rows written a day | 2 a run: 288                                                                   | Typical 1 to 2. Cap: 2 a reading run, 8                 |
| Rows read          | A run: 2. A read: 73 summaries per isolate per 10 minutes, or one market's row | A run: 1, or 2 when it reads. A read: 2 rows per 10 min |
| Subrequests        | 3 at most: two `fundingHistory` (weight 20 + 25 each) and one `candleSnapshot` | 0, or 1 page                                            |
| D1 statements      | 3 (state, market, one batch)                                                   | 1, or 3 when it reads                                   |
| CPU a run (native) | 0.53 ms for two 500-row replies, a full stored series, merge, summary and JSON | 0.06 ms to parse a real page (100 KB)                   |

Hyperliquid weight: at most about 110 a funding run, one run every 10 minutes, about 11 a minute
against the 1,200 an IP may use. Worst case for every scheduled job: market ingester 1,104 runs × 30
= 33,120, news 6,588, positioning 3,048, statistics 192, funding 288, meetings 16, so 43,252 of the
50,000 `tests/write_budget.rs` allows. Production's `funding_ingested` and `meetings_read` logs
confirm the Worker's CPU; the native figures were measured on 2026-12-09 with a release build.
Production ran statistics at about 44 ms against about 2 ms natively, twenty times over. At that
ratio a funding run would use about 11 ms, near the free plan's 10 ms, and a bank page about 1 ms.
If funding runs are cut, the backfill page is halved first.
