# Stored market history and catalog

Owner: Dexera maintainers | Reviewed: 2026-11-28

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
  Not verified: needs a deployment.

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

## Remaining

- Deploy, then confirm `market_synced` events and the database's growth in production.
- Watch for `hyperliquid_rejected`; if it appears, decide on a Durable Object or a relay.
