# Real prices in the chat simulation and portfolio demo

Owner: Dexera maintainers | Reviewed: 2026-11-29

## Objective

From the owner's request on 2026-11-28: the chat simulation and the portfolio demo quote
Hyperliquid's prices, the same ones the terminal shows, instead of `mock::market`'s. This resolves
the tech-debt row "Simulated prices beside real". The portfolio stays a simulated portfolio: real
prices, simulated positions. No wallet, signing or real-funds access.

Scope: `mock::chat`, `mock::portfolio`, a shared price reader for them (`mock::prices`), one
cheaper `MarketData` read, the portfolio snapshot's price status and its notice in the web app.
Out of scope: the mock assistant (it already reads `MarketData`), open orders (already priced from
`MarketData` by the assistant), the ingester.

## Context

- [ADR 0011](../../decisions/0011-hyperliquid-market-data.md): Hyperliquid adapter, caches and
  stored history (`lean` in production: 1h, 4h and 1d only).
- [ADR 0006](../../decisions/0006-mock-providers.md): mock providers, local only.
- [Portfolio conventions](../../product/portfolio-demo.md).
- Constraints from the brief: Cloudflare free plan (100,000 D1 rows written a day, about 10 ms
  CPU a request), Hyperliquid's 1,200 weight a minute per IP shared by Workers, no Hyperliquid
  call per request or per simulated message, a working and clearly labeled fallback, owner
  isolation unchanged, deterministic tests. A later message allowed new D1 writes; this design
  needs none.

## Where the mock prices came from

- **Chat.** `mock::chat::render` called `mock::market::quote(asset, second)` for every line: the
  simulated spot price (perpetual when there is no spot market) at the line's second, and its
  24 hour change. It filled `{price}`, `{change}`, `{dir}`, `{level}` and `{floor}` in 82 of the
  115 templates (scripts, singles and replies to real people).
- **Portfolio.** `mock::portfolio::price` called `mock::market::perpetual_price(instrument,
second)` for every entry, exit and daily mark of ten perpetuals, replaying every six-hour slot
  since 2024-01-01 to carry closed results into opening cash.
- **Assistant.** Its market evidence and the open-orders attachment already read `MarketData`;
  its portfolio attachments read the portfolio service, so they follow the portfolio.

## Decisions

- **Read through the `MarketData` port, not the stored candles directly.** The port already
  prefers Hyperliquid's window, falls back to stored candles when Hyperliquid fails, validates
  every reply and keeps vendor payloads in the adapter. With `MARKET_DATA=mock` it serves the
  deterministic mock, so the Rust and browser tests stay offline and deterministic with no new
  fixture path. Reading D1 directly would duplicate the adapter's merge and depend on local
  stored history, which is forward only and usually short.
- **One shared, per-isolate price reader (`mock::prices::DemoPrices`).** It holds:
  - _Live quotes_: last price and 24 hour open of the demo's ten perpetuals, read through a new
    `MarketData::last_prices`, refreshed at most every five seconds. Hyperliquid's override
    shares the adapter's cached catalog (one minute) and mid prices (one second) and skips the
    ticker's day range, so it adds no `candleSnapshot` request. The last good read is kept for
    the fallback.
  - _Hourly opens_: the 1h candles of the ten perpetuals covering the portfolio window, read once
    per isolate (about 1,520 candles each), then only the new candles when a six-hour slot opens.
    Closed candles never change, so the cache is append only and bounded to the window.
    Cold start costs ten `candleSnapshot` requests (about 45 weight each, 450 in all) once per isolate, then about ten requests every six hours. These weights are estimates, not
    measurements. Reads are cached, not made per request or message; requests that miss together
    can each read.
- **Portfolio account model.** Replaying every slot since 2024 needs prices Hyperliquid no longer
  keeps at hourly resolution and would cost thousands of weight. Instead the simulated account
  is re-opened with $25,000 at 00:00 UTC each day, 62 days back, and replayed to now: at most a
  few hundred trades, all inside the hourly cache. Within a UTC day every read agrees exactly;
  at midnight the curve's level moves by the results of the day that rolled out of the replay.
  An execution's price is the open of the 1h candle it happens in, so executions change only
  after an outage (see the fallback below).
  Historic daily marks use the same rule; the latest mark is the live price. Trade ids keep the
  2024-01-01 slot numbering.
- **Chat quotes.** A line quotes the live price of the minute it is said in. Quotes are kept per
  asset and minute for 90 minutes, so a post and its typo fix, and the typing indicator before
  it, agree. Lines backfilled when a room is first read quote the price at the time of playing.
  The intent was that people quote only a price at most a minute old and otherwise pick lines that
  quote no price. The merged code does not do that during an outage: see Remaining risks.
- **Fallback and labels.** The portfolio snapshot gains `prices: { source, as_of_ms, stale }`.
  - Live quote at most a minute old: `hyperliquid`, not stale.
  - Hyperliquid failing with cached data: the cached hourly opens and the last good quote (or the
    last cached candle's close), `stale: true` with the time of that price. Executions in hours
    not yet read take the latest known price and are corrected once the hour is read.
  - No real data at all: `mock::market` prices for everything, `source: simulated`, stale.
    The web toolbar shows "Hyperliquid is unavailable. Showing its prices from hh:mm:ss UTC." or "Hyperliquid is
    unavailable. Showing simulated prices." With `MARKET_DATA=mock` the source is `simulated` and,
    as before, no notice is shown.
- **No D1 writes, no ingester change.** The write budget test is untouched.

## Acceptance criteria

- With `MARKET_DATA=hyperliquid`, chat lines quote the terminal's last price for their asset and
  the portfolio values open positions at it. Evidence: browser check on `pnpm dev`.
- A failed market read leaves the portfolio working and labeled stale or simulated, and the chat
  playing without price lines. Portfolio: met (Rust tests, browser check). Chat: **not met** once it has quoted a price (see
  Remaining risks); only a cold failure plays without price lines, by unit test. The chat's
  failure state was not checked in the browser.
- No Hyperliquid request per portfolio read or chat play once warm. Evidence: unit tests that
  count market reads.
- Owner isolation unchanged: the account seed still comes from the authenticated owner.
- Tests stay deterministic: fixture or mock `MarketData` only.

## Steps

- [x] `MarketData::last_prices` with a Hyperliquid override and tests.
- [x] `mock::prices::DemoPrices` with tests (caching, refresh, fallback).
- [x] Portfolio: daily re-opened account over `DemoPrices`, `prices` status, tests.
- [ ] Chat: quotes from `DemoPrices` and tests are done; price-free lines without a fresh quote
      fail during an outage.
- [x] Wiring in `worker_entry` and test support; contracts regenerated.
- [x] Web notice for stale or simulated portfolio prices.
- [x] Docs: ADR 0006 and 0011 amendments, portfolio conventions, backend and frontend guides,
      tech debt.
- [x] `pnpm check`, `pnpm contracts:generate`, browser verification on `pnpm dev` (desktop and
      phone).

## Validation

Run on 2026-11-28 in the worktree, macOS, against live Hyperliquid.

- `cargo test -p dexera-api`: all pass. New tests: `mock::prices` (4: shared live quotes,
  hourly cache read once then only new hours, failure keeps cache and waits 30 s, cold failure),
  `mock::portfolio` (5: market-priced executions and marks, warm reads make no candle reads and
  one quote read per five seconds, same-day ledger and immutable executions, midnight and cold
  isolate agree, stale and simulated fallback), `mock::chat` (2: per-minute quotes, price-free
  lines without quotes), Hyperliquid `last_prices_read_no_candles`.
- `pnpm contracts:generate`: adds `PortfolioPrices` and `PortfolioSnapshot.prices`; diff
  reviewed (validators regenerated).
- `pnpm check`: passes. One run failed in `packages/api-client/tests/market.test.ts` ("a caller's
  signal does not lift the request timeout", a 10 ms timer checked after 30 ms under load); it
  passed 3 of 3 runs alone and in the next full run. Not touched by this change.
- Browser on `pnpm dev` (artifacts in `.artifacts/dev-2026-11-28T13-08-39.140Z-67201`):
  - Portfolio marks equal Hyperliquid's `allMids` exactly (SOL 70.8015, LINK 9.16075, AVAX
    6.4839, XRP 0.938715); `prices: {source: hyperliquid, stale: false}`.
  - Chat lines quote live prices: "BTC is underrated at 59,228" while the terminal showed 59,208
    to 59,215; "ETH 1,648" (mid 1,647.75); "DOGE at 0.0566" (0.056572); SOL levels 70 and 71
    (70.80).
  - Hyperliquid became unreachable from this machine during the run, cause unknown (`hyperliquid_timeout`, curl to Hyperliquid timed
    out): the portfolio kept loading and showed "Delayed prices · Hyperliquid is unavailable.
    Showing its prices from 13:10:15 UTC." with the last prices; it went back to live when
    Hyperliquid answered.
  - Phone (375 px): live portfolio has no notice and no horizontal scroll. The notice's phone
    layout was checked by inserting the same markup after the outage ended (wraps under the
    badge, no horizontal scroll), not during a real outage.
  - Logs: no `hyperliquid_rejected` or 429. Warm portfolio reads 8 to 13 ms, cold 1.1 s, one
    read during the outage 8 s (the adapter's request timeout).
- Not run locally: `pnpm smoke` / `pnpm build`; CI ran them (below). Browser tests use `MARKET_DATA=mock`,
  where the portfolio's prices are `simulated` and not stale, so no notice appears.

Merge and deploy (2026-11-28):

- [PR #178](https://github.com/dexera-hq/dexera/pull/178), head `48bb994`: CI run 46148576943
  passed (scope, check, smoke 1 and 2; docs skipped).
- Squash-merged as `417cc76` at 13:27:11 UTC. CI run 46149686503 on `main` passed, and Deploy run
  46149703173 succeeded. The deployed site was not checked; both demos are local only.

## Remaining risks

- **Defect found on 2026-11-29, after the merge: chat repeats a stale price during an outage.**
  `Quotes::at` lends a quote up to ten minutes old to a minute without one and stores it under
  that minute, so it is lent on again. A throwaway test with no live price still got the old
  quote 120 minutes later. The unit tests missed it: they check one loan and a cold start, not a
  run of minutes. Nothing in the chat labels the price. Tracked in
  [tech debt](../tech-debt.md); local only.

- Cold isolates each spend about 450 weight once; several cold isolates on one IP in the same
  minute could reach Hyperliquid's limit. Local only today, since both demos are refused outside
  `DEXERA_ENVIRONMENT=local`. The owner accepted this risk on 2026-11-29, because only a
  few developers use the app.
- The portfolio curve's level moves once a day at 00:00 UTC.
- While Hyperliquid times out, a portfolio read that is due a live quote waits for the adapter's
  timeout (about 8 s, at most once per five seconds); others use the cached quotes.
- Chat lines played when a room is first read (up to an hour back) quote the price at the time
  of playing, not the price at their timestamp.
