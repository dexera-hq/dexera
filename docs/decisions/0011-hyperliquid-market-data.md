# ADR 0011: Hyperliquid as the market data provider

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: accepted on 2026-11-28 by the owner's request to choose a market data provider,
preferably free, and use it everywhere. Resolves the "Market data provider" row of
[open decisions](open.md) for the first provider.

## Context

Market routes (catalog, candles, live updates) were served only by the local mock
([ADR 0006](0006-mock-providers.md)); production answered 503, so the terminal, alerts and the
assistant's evidence had no real prices. Dexera trades spot and perpetual markets on DEXs, and
Hyperliquid was already a candidate. The provider must be free or nearly so, run from a
Cloudflare Worker (no threads, `fetch` and outbound WebSockets only), cover spot and
perpetuals, and serve candle history at the terminal's six intervals plus a live feed.

## Decision

`MARKET_DATA=hyperliquid` selects `market::hyperliquid::HyperliquidMarket`, in every
environment, including local development by default.

- **Source.** Hyperliquid's public info API (`POST https://api.hyperliquid.xyz/info`) and
  WebSocket (`wss://api.hyperliquid.xyz/ws`). Both are free and need no key or account, so the
  adapter holds no secret.
- **Catalog.** Every perpetual that is not delisted (about 180), then the spot markets quoted in
  USDC with at least $100,000 of 24 hour volume (about 15), by volume. Ids are upper case
  (`KPEPE-PERP`), and `base` keeps Hyperliquid's name (`kPEPE`). Price decimals follow
  Hyperliquid's tick rule: five significant figures, capped at 6 (perpetual) or 8 (spot) minus
  the size decimals. Perpetual names come from a short table and spot names from the token's
  full name, falling back to the symbol.
- **History.** `candleSnapshot` for the requested window. Hyperliquid keeps the latest 5,000
  candles per interval (about 3.5 days of 1 minute candles), so Dexera stores its own copy (see
  Stored history below) and reads stored candles for anything older.
- **Ticker.** The last price is the mid (`allMids`). The 24 hour open (the previous day's
  price) and the base volume come from the catalog's asset contexts. The 24 hour high and low
  come from the hourly candles that overlap the last day, combined with the last price. On
  perpetual markets, `Ticker::perpetual` also carries the mark and oracle prices, the funding
  rate for one hour (`market::FUNDING_INTERVAL`, exported as `funding_interval_seconds`), the
  next settlement at the top of the hour, open interest in USD (`openInterest * markPx`) and the
  maximum leverage from the catalog's metadata. All come from the `metaAndAssetCtxs` and
  `activeAssetCtx` replies already read, so they add no request weight and no D1 write. A
  context is read as its market's kind (`Contract`), so a spot market never carries them. A
  perpetual whose context lacks them or carries unusable ones (a negative open interest, a zero
  oracle) keeps its price and listing and leaves `perpetual` out: refusing the whole context
  would drop the market from the snapshot, and the catalog would delist it.
- **Live updates.** One upstream WebSocket per market stream subscribes to `candle` and
  `activeAssetCtx` and sends one update each second with the latest state. A stream ends with an
  error event when the socket fails, refuses the subscription, sends inconsistent data or stays
  silent for 60 seconds, and the client reconnects as before. The Worker pings an idle socket
  every 30 seconds and closes it when the client goes.
- **Budget.** Hyperliquid limits each IP to 1,200 weight a minute. Each isolate caches resolved
  values only: the catalog with its contexts for a minute (2 × 20 weight), mid prices for a
  second (2 weight), and each market's day range for five minutes. The alert job (ADR 0023)
  reads every alerted market through `MarketData::quotes`: those markets' stored catalog rows, the
  mid prices, and the statistics replies only for the kinds of market whose other metrics it
  watches (ADR 0023, amended 2026-12-11), and the last five closed minutes' candles of at most 20
  of them, one request each (400 weight). Workers
  refuse to share a pending request between requests, so pending reads are not shared.
- **Validation.** Replies are untrusted. Numbers must be finite. Prices and marks must be
  positive, and candles must be consistent (low ≤ open/close ≤ high, volume ≥ 0). A
  malformed reply is a provider error (503, or an error event on a stream). It is never
  cached and is logged with an event name only.
- **Stored history.** A per-minute cron runs an ingester (`market::hyperliquid::sync`) that
  copies closed candles into `market_candles` in a separate D1 database (`dexera-market`,
  binding `MARKET_DB`, migrations in `apps/api/market-migrations`), so backups and restores of
  the account database stay small. It copies each listed market's 1 minute candles hourly and
  its other intervals every six hours, from where the last copy ended, spending at most 150
  weight a run. Copies run forward only: a pair's first copy is its latest closed candle.
  `MARKET_HISTORY` sets what is stored, because D1 limits rows written per day for the whole
  account, the account database included (see the amendment below):
  - `lean` (the default, for D1's free plan of 100,000 rows written a day): 1h, 4h and 1d
    candles, kept for good, at most 30 rows a run (43,200 a day). About 195 markets need about
    11,000 a day and about 0.1 GB a year. 1m, 5m and 15m come from Hyperliquid alone, which
    keeps about 3.5, 17 and 52 days of them, and have no stored fallback.
  - `full` (Workers Paid): every interval, at most 1,000 rows a run (1.44 million a day). That
    is about 360,000 rows written a day plus as many deleted,
    and about 2.5 GB once the 90 days fill, growing about 0.2 GB a year, inside the plan's
    included D1 usage.

  A copy that does not fit a run's rows stops partway and records how far it got, so the next
  run goes on. History reaches back to the first run that stored the interval. 1m, 5m and 15m
  candles are kept for 90 days, whichever mode stored them; the daily cron deletes older ones
  for every market, listed or not, about a day's worth each run.

- **Reads.** Candles inside Hyperliquid's window come from Hyperliquid; older ones come from
  storage. When Hyperliquid fails, stored candles stand in and only a read with none is a 503.
  Tickers and live updates still need Hyperliquid.
- **Catalog.** The ingester stores the catalog every five minutes (`market_instruments`), and the
  API reads it from storage, falling back to Hyperliquid's markets until one is stored. A
  perpetual is listed until Hyperliquid delists it. A spot market is listed once its daily
  volume reaches $100,000 and stays listed until it spends seven days below $50,000, so markets
  near the threshold no longer come and go. A market that stops being listed is kept as
  delisted: `GET /v1/market/instruments` returns it under `delisted`, its stored candles stay
  readable (its latest ones when no `before_ms` is given), it has no ticker or stream, and it is
  listed again if it returns. The terminal's market search offers it in a "Delisted, history
  only" group; charting it loads stored history, opens no stream and shows a "Delisted" badge whose
  tooltip explains what that means, and the Alerts tab's "New alert" button is off, as are
  Restart, Edit and Copy on an alert whose market is delisted, each with a tooltip saying why
  (they need a live price, so the API would refuse them). Running
  alerts on it stay running (they trigger again if it returns), and each owner is told once: the
  ingester reports markets delisted in the last day on every catalog run, and the cron stores an
  `delisting` notification (its own kind, with the alert's definition and no value) for each
  running alert without
  one since that delisting (`alerts::notify_delisted`). Repeating a run adds none, and a failed
  write is retried by the next catalog run for a day. The alert panel also marks those alerts
  "Market delisted".
- The mock stays available locally (`MARKET_DATA=mock`, or `DEXERA_MARKET_DATA=mock` for the dev
  runner) for offline work, and the browser tests and Rust route tests use it, so they stay
  deterministic and need no network.

## Amendment (2026-11-28): fit the free plan

The first deployment copied Hyperliquid's whole window, about 4,900 rows a minute, and used up
the account's 100,000 rows written a day within about 20 minutes. Writes to both databases
then failed until midnight UTC, sign-in included. The account is on the free plan, not
Workers Paid as assumed above. Even without that first copy, every interval needs about 370,000
rows a day. So copies became forward only, and `MARKET_HISTORY` chooses between `lean` and
`full`, each with a hard row budget per run. 15m is not in `lean`: it would add 38 days to
Hyperliquid's 52 for about 80% of the writes once its deletions start. After an upgrade,
setting `full` stores every interval. Filling the history behind the forward copies, as far as
Hyperliquid still keeps, needs where each pair's stored history starts, which a later market
migration adds; a migration could not be applied while writes were blocked. Expiry moved from
each copy to the daily cron, for every market, so the 1m candles stored on the first day
expire too.

## Amendment (2026-11-28): stay on the free plan

The owner decided on 2026-11-28 that Dexera stays on Cloudflare's free plan for now, since
production has no real users yet. Production keeps `MARKET_HISTORY=lean`, and
`apps/api/tests/write_budget.rs` fails if `wrangler.jsonc` sets another mode or if the
ingester's worst case (cron runs a day times the `lean` row budget) exceeds half of the free
plan's 100,000 rows a day. The `full` backfill and the market migration recording where each
pair's stored history starts wait for an upgrade to Workers Paid: that upgrade is what
triggers them, together with switching to `full`. Until then 1m, 5m and 15m history reaches
only as far back as Hyperliquid keeps.

## Amendment (2026-12-09): Workers Paid

The account moved to Workers Paid ([ADR 0022](0022-workers-paid.md)), so the upgrade this
amendment's predecessor waited for has happened, and D1's daily write cap is gone. Production still
keeps `lean`: `full` needs the market migration recording where each pair's history starts and the
backfill ([market history](../plans/completed/market-history.md)), and its worst case (1,000 rows a
run) passes the market database's daily write budget, so the guard in `apps/api/src/budget.rs`
would stop the ingester for the rest of a day. Switching needs that budget raised with it, within
[the budgets](../engineering/deployment.md#plan-and-budgets), and a check of the storage the short
intervals add. `apps/api/tests/write_budget.rs` holds both. The same day the owner chose to stay on
`lean` for now: the migration, the backfill and `full` are not scheduled, and 1m, 5m and 15m history
reaches only as far back as Hyperliquid keeps.

## Amendment (2026-11-28): real prices in the local demos

The chat simulation and the portfolio demo read prices through this adapter
([plan](../plans/completed/real-demo-prices.md)). A new `MarketData::last_prices` returns each
market's last price and 24 hour open from the cached catalog and mid prices, without the
ticker's day range, so it reads no candles. One `mock::prices::DemoPrices` per isolate reads it
at most every five seconds, and reads the ten demo perpetuals' 1 hour candles once for the
portfolio window (about 1,520 each, about 450 weight in all), then only new hours each six-hour
slot. Both demos stay local only. They write nothing and the ingester is unchanged, so the
write budget and its tracked markets are unchanged.

## Amendment (2026-11-29): one letter symbols

`InstrumentId` required two to ten characters before the hyphen, so the perpetuals `S` (Sonic) and
`W` (Wormhole) were dropped. Nothing depended on the minimum. The base is now one to ten
characters; the quote stays two to ten, and everything else is refused as before. Comparing the
live catalog with the API found no other perpetual dropped. The portfolio had its own copy of the
rule, which also refused symbols that start with a digit (`2Z`, `0G`); it now uses `InstrumentId`.
Chat and the assistant do not look for market ids in text, and the simulated people's closed list
of assets must have no one letter symbol, since "it's" contains the word "s". Market search ranks
exact symbols first, because one letter matches almost every row.

Still left out on purpose: delisted perpetuals Dexera never listed, USDC spot markets under the
volume rule, spot pairs quoted in anything else (`HYPE` in `USDT0` and `USDE`), and the perpetuals
of Hyperliquid's builder-deployed DEXs (names such as `xyz:TSLA`), which have their own catalogs.

The wider pattern is not readable by older code. While the API is newer than the web app, the web
app refuses the whole catalog once it holds `S-PERP`; the same is true of a page left open from
before, until it is reloaded. An API rolled back past this change cannot read the stored catalog:
it lists Hyperliquid's live markets instead, and the ingester stops until the API is rolled
forward. Alerts and notifications on these markets would fail to read for their owners. Prefer
rolling forward.

## Alternatives

- **Binance, Bybit, OKX public APIs.** These are free and deep, but they are centralized venues
  rather than the DEX markets Dexera trades. Binance also refuses requests from US IPs, where
  a Worker may run.
- **CoinGecko and CoinMarketCap.** Their free tiers need a key, have low request budgets and
  coarse candles, and include no perpetuals or live feed.
- **Paid aggregators (Kaiko, Amberdata, CoinAPI).** They cover more venues but cost money and
  need a key. That is premature before the product needs more venues.
- **Polling REST for live updates.** A 1 second `candleSnapshot` poll costs about 1,200 weight a
  minute for each open chart, the whole IP budget.

## Consequences

- The terminal, alerts and the mock assistant's evidence use real Hyperliquid prices in
  production and locally. Responses carry `source: "hyperliquid"`. The chat simulation and the
  portfolio demo quote the same prices (amendment below).
- Instruments change with Hyperliquid's listings, and spot markets with a week's low volume.
  An alert on a delisted market waits; its owner gets a notification and the panel marks it.
- Cloudflare's egress IPs are shared, so another tenant can use up Hyperliquid's per-IP budget.
  The symptom is 429 replies (`hyperliquid_rejected`). The catalog and stored history then still
  load, but tickers, alerts and live updates wait, and the ingester stops for the minute. The remedy is a Durable Object
  that fans out one socket per market, or a dedicated node or proxy. Each of those needs its own
  decision. [Hyperliquid egress](../plans/active/hyperliquid-egress.md) plans the fix and
  [ADR 0026](0026-hyperliquid-egress.md) proposes the endpoint (2026-12-11).
- Hyperliquid's API terms apply. The data is used to display markets inside Dexera, not
  redistributed as a feed.
