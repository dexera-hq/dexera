# Stored market history and catalog

Owner: Dexera maintainers | Reviewed: 2026-12-10

## Objective

From the owner's request on 2026-11-28: keep our own copy of Hyperliquid's market data so charts
reach past Hyperliquid's 5,000 candle window, survive Hyperliquid outages and rate limits, and
markets stop coming and going with spot volume. Keep 1m, 5m and 15m candles for 90 days and
longer intervals for good. Shared IPs get no separate fix for now: the stored data is the
mitigation.

Follow-up the same day: notify the owners of alerts whose market is delisted, and offer delisted
markets in the terminal's market search, charting their history with a warning. Then: that warning is only a yellow "Delisted" badge
in the header, explained by its tooltip. Then: no new alerts on a delisted market, and no restarting,
editing or copying an alert on one; those buttons are off with a tooltip, so nobody reaches the
API's refusal.

Out of scope: a Durable Object or relay with its own IP, history older than Hyperliquid's window
on the day the ingester first runs.

## Decisions

Recorded in [ADR 0011](../../decisions/0011-hyperliquid-market-data.md): a separate D1 database
(`dexera-market`, binding `MARKET_DB`); a per-minute cron ingester within 150 weight a run
(1m copies hourly, other intervals every six hours); stored candles behind Hyperliquid's window
and as a fallback; a stored catalog with entry at $100,000 of spot volume and exit after seven
days below $50,000; delisted markets kept, listed under `delisted` in the catalog response, with
readable history and no ticker or stream.

## Acceptance criteria

- The ingester stores the catalog and closed candles within its weight budget, and repeats no
  work until a pair's cadence passes. Done: unit tests and a local run.
- Candles older than Hyperliquid's window come from storage with no Hyperliquid request; stored
  candles stand in when Hyperliquid fails. Done: unit tests and a local read.
- Short-interval candles expire after 90 days, for listed and delisted markets. Done: unit
  tests.
- A delisted market leaves `instruments`, appears under `delisted`, returns its latest stored
  candles, has no ticker, and its stream answers 404. Done: unit tests and a local run.
- A running alert's owner gets one `delisting` notification per delisting, however often
  the ingester reports it; stopped alerts get none; a delisting after a return notifies again.
  Done: an API integration test and a local run.
- The market search lists delisted markets in their own group; charting one shows the
  "Delisted" badge with its tooltip, loads its history and opens no stream; a listed market
  streams again. Done: a local run in headless Chromium, desktop and phone width.
- In production, the ingester runs every minute and `dexera-market` fills within about a day.
  Failed: the first copy exceeded D1's free daily write limit (see below). Not verified since the
  fix was deployed (#176).
- The ingester never writes more than its mode's row budget a run, copies forward only and
  stores only 1h, 4h and 1d in `lean` (the default); a copy over the budget goes on in later
  runs without a gap. Done: unit tests.

## Evidence (2026-11-28, local)

- `pnpm check` passed, including 20 Hyperliquid unit tests (8 new: listing rules, delisting,
  ingester budget and cadence, expiry, stored history, fallback, delisted reads), the deploy
  harness tests for two databases and both Rust lint targets.
- `pnpm dev` with `/cdn-cgi/handler/scheduled?cron=*+*+*+*+*`: the first run stored 195 markets
  (18 spot) and 4,900 BTC-PERP 1 minute candles at 142 weight; later runs copied one 4,900 candle
  pair each at 102 weight. Reads of a window from the stored part returned 30 candles. With
  ETH-PERP marked delisted in the local database, the catalog listed 194 markets and ETH-PERP
  under `delisted`, its candles returned the last stored minutes and its stream answered 404.
- Follow-up, `pnpm check` passed with the delisting notice tests (API integration, client
  validators, web wording) and a migration adding an `event` column (later dropped, see below). On `pnpm dev`, a stored
  market Hyperliquid does not report (`ZZTEST-PERP`, with BTC-PERP's candles copied) and a
  running alert on it: the next catalog run delisted it and logged `alert_markets_delisted`
  with one notification, which `GET /v1/notifications` returned with `event: "delisted"`, the
  alert's message and no value. In headless Chromium the terminal at
  `?instrument=ZZTEST-PERP` showed the warning and the "Delisted, history only" badge, loaded
  candles and requested no stream; the search listed it under "Delisted, history only"; BTC-PERP
  then opened its stream with no warning. The test rows were deleted afterwards. After the
  banner was replaced by the badge, Chromium showed no banner, a "Delisted" badge, and its
  tooltip on hover. With the Alerts tab open on that market, "New alert" was `aria-disabled`, its
  tooltip said the market is delisted and a click opened no dialog; on BTC-PERP it opened the
  form. With a running and a triggered alert on it, Edit, Copy and Restart were `aria-disabled`
  with the delisted tooltip, clicks opened nothing and sent no request, and Restart all was off.
- Hyperliquid was briefly unreachable from the test machine. The ingester logged
  `hyperliquid_timeout` and `market_sync_catalog_failed`, stored nothing, and the next run
  succeeded.

- Cleanup pass over this change: `Interval::parse`, `millis` and `open_of` replace the candle
  arithmetic repeated in the adapter, ingester and D1 adapter; `InstrumentKind` uses the shared
  `wire_enum!`; the ingester reports `Delisting` records instead of tuples; the adapter's three
  caches share one helper; the in-memory store keys by `Interval`. On the web,
  `MarketCatalog`, `findMarket` and `isDelisted` (`lib/market-format.ts`) replace four copies of
  the listed-then-delisted lookup, and the terminal passes one catalog instead of two lists.
  `pnpm check` passed.
- Delistings became their own notification kind, `delisting` (`DelistingNotification`, no
  value), so `AlertNotification` always carries its value again and the contract states both
  shapes exactly. The `event` column and its migration were removed before release; the rows
  fit migration `0004`. Unread counts, the "Delisted markets" receive setting in the control
  center (on by default, also for cookies written before it) and the toast and panel wording
  follow the kind. `pnpm check` passed. On `pnpm dev`, a running alert on a delisted
  `ZZTEST-PERP`: the 13:35 catalog run logged `alert_markets_delisted` with one notification,
  which the API listed as `kind: "delisting"` without a value and `unread.delisting: 1`. In
  Chromium the panel showed "ZZTEST-PERP was delisted" and which alert waits; the control
  center listed "Delisted markets" as a third receive setting; turning it off emptied the
  panel and the tile read "2 of 3 kinds". The detail was 31px too short for the third row, so
  it now grows to 20.25rem. The test rows were deleted afterwards.

## Incident (2026-11-28): D1 daily write limit

About 20 minutes after the deployment at 06:01 UTC, Cloudflare blocked row writes for the
account until 00:00 UTC: the first copy wrote about 4,900 rows a minute against the free
plan's 100,000 a day, and the limit covers the account database too, so sign-in, sessions,
alerts and notifications could not write. The fix (ADR 0011 amendment) copies forward only
and adds `MARKET_HISTORY` (`lean` by default, `full` for Workers Paid), each with a row
budget per run, and the daily cron now expires every market's short candles. It must be deployed before the
reset, or the old ingester uses up the limit again. It adds no migration, which could not be
applied while writes are blocked.

Evidence for the fix (local, 2026-11-28): `pnpm check` passed with new ingester tests
(forward only, the intervals each mode stores, the row budget, a copy resumed over runs) and
expiry for every market. On `pnpm dev` against Hyperliquid, the first run stored the catalog
(194 markets) and later runs wrote 14, 10 and 10 rows: one closed 1h candle and its sync
record per market, nothing shorter. `EXPLAIN QUERY PLAN` on the expiry delete searches the
primary key per market rather than scanning the table.

## Decision (2026-11-28): stay on the free plan

The owner decided that Dexera stays on Cloudflare's free plan for now; production has no real
users yet ([ADR 0011](../../decisions/0011-hyperliquid-market-data.md), second amendment).
Production keeps `MARKET_HISTORY=lean`. `apps/api/tests/write_budget.rs` checks that
`wrangler.jsonc` sets `lean` and that the ingester's worst case, 1,440 runs a day at 30 rows,
stays under half of the free plan's 100,000 rows a day. The `full` backfill and the market
migration recording where each pair's stored history starts are deferred: an upgrade to
Workers Paid triggers them, with the switch to `full`. They are not remaining work on the free
plan.

## Update (2026-12-09): Workers Paid

The account moved to Workers Paid ([ADR 0022](../../decisions/0022-workers-paid.md)), which
unblocks the migration, the backfill and `full`. They remain to be built. `full`'s worst case
(1,000 rows a run) passes the market database's daily write budget, so switching raises that
budget too, within [the budgets](../../engineering/deployment.md#plan-and-budgets), after the
storage the short intervals add is estimated. The owner chose the same day to stay on `lean` for
now, so the migration, the backfill and `full` are not scheduled.

## Closed (2026-12-10)

The production criterion is met by the [2026-12-09 reading](stream-reads.md#production-reading-2026-12-09):
every scheduled run since 2026-12-01 succeeded (12,146, none cut), a catalog run reads the stored
catalog of about 213 markets, and the market ingester wrote about 8,500 rows in 15 hours, about 9
rows a run against `lean`'s 30. Both databases together wrote 14.4 to 15.0% and read 1.7 to 1.8% of
the free plan's daily limits on idle days. Merged in #172 (ingester and stored history), #176 (the
write limit fix) and #177 (`tests/write_budget.rs`), and the budgets ledger since #239. Not checked
one by one: the `rows` field of each `market_synced` line.

What stays is not this plan's work. The owner kept `lean` on 2026-12-09, so the migration, the
backfill and `full` wait for a decision, and `hyperliquid_rejected` is what reopens a Durable Object
or a relay ([open decisions](../../decisions/open.md)). The first 1m expiry is an operating check in
[deployment](../../engineering/deployment.md#operating).

The items below were the plan's remaining work when it was last active.

- Confirm in production that `market_synced` events report `rows` within the `lean` budget and
  that both databases' rows written and read stay far below the daily limits. On 2026-11-30 the
  owner reported "Production works", a general report without row figures, so it does not settle
  this ([quality](../../engineering/quality.md)).
  On 2026-12-01 ([figures](stream-reads.md#production-reading-2026-12-01)): 1,438 of the 1,440 minute runs of
  2026-11-30 were recorded, all successful, and daily rows were far below both limits. Not checked: the
  `rows` in `market_synced` logs, and that storage filled.
  CI run 46334988671 on `af5de04` (full scope) and Deploy run 46335381373 passed.
- The 1m candles stored on 2026-11-28 expire from about 23 to 27 February 2027, at roughly
  29,000 deletes a day; check the daily rows written then
  ([deployment](../../engineering/deployment.md#operating) has the estimates and when to revisit).
- Watch for `hyperliquid_rejected`; if it appears, decide on a Durable Object or a relay.
