# Intelligence market context

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Objective

Give Intelligence the context behind a market's moves beyond news: where large speculators stand
in futures (positioning), how the market usually behaves at this time of year and how restless it
is now (seasonality and volatility), what is scheduled (the calendar), and one outlook per market
that puts them beside the day's news. Each source is an adapter behind the source model of
[ADR 0019](../../decisions/0019-news-ingestion.md), generalized in place
([ADR 0020](../../decisions/0020-market-context-sources.md)).

Phase three (2026-12-09) records the owner's decisions on crediting, the ECB and BoJ calendars and a
lean per market, adds those calendars read from the banks' sites, funding history, and the lean
with its weighted factors on the page (ADR 0020, phase three).

Out of scope: paid sources, models, and any use of the outlook or its lean in trading.

## Acceptance criteria

- A survey ranks candidate sources by value, terms, cost and budget, and records the ranked
  future sources and open decisions (ADR 0020).
- Positioning reads both CFTC report families in bounded runs on the market cron's slots, stores
  each week once, rests when no report is due, records failures and recovers. Unknown markets,
  bad dates and figures are skipped, never stored.
- Statistics compute one market a run from the configured market data provider, replace one row,
  and keep the last statistics when the provider fails.
- The calendar serves published and computed events over a span of at most 92 days.
- The outlook combines news, positioning, the season, volatility and events per market, with typed
  reasons and confidence capped at 60. Nothing trades on it.
- `tests/write_budget.rs` holds every scheduled job under 50,000 rows a day.
- Intelligence has Positioning, Seasonality and Calendar tabs and outlooks on Markets, with Skullet
  loading, empty, stale and error states, on desktop and phone, light and dark, naming no
  provider. The chosen market and season market persist in the cookie, and the day picker applies
  to every tab.
- `pnpm check`, `pnpm build` and `pnpm smoke` pass with unit, harness and browser tests, and CI is
  green on the pull requests.

## Steps

1. Survey and decision (ADR 0020). Done.
2. API: `SourceDescriptor`, `source::SOURCES` and `intel_sources` generalized, `fetch::SourceTransport`,
   `positioning` (report adapter, ingester, D1 store, `POSITIONING`, `mock::positioning`),
   `stats` (compute, ingester, store), `calendar`, `outlook`, `slots`,
   `market-migrations/0004_market_context.sql`, five read routes. Done (first pull request).
3. Web: route handlers, the three tabs, minimal Markets cards with a detail dialog and outlook, the
   shared day picker, the cookie's new fields,
   browser tests (`tests/e2e/intelligence-context.spec.ts`). Done (stacked pull request).
4. Docs: ADR 0020, open decisions, architecture, backend and frontend guides, README, UI sources.
   Done.
5. Confirm the Worker's CPU per statistics run in production. Done on 2026-12-09
   ([figures](stream-reads.md#production-reading-2026-12-09)): 59 runs, P50 43.7 ms, P90 62.1 ms,
   maximum 71 ms, every run over the free plan's 10 ms (about 2 ms natively), none cut or failed.
   Positioning runs used P50 8.4 ms, maximum 25 ms, and its first fill wrote 1,731 report rows in
   the first 15 hours; one CFTC read was unreachable (16:03 on 2026-12-08) and the next succeeded.
6. Phase three, API (first pull request): `MarketData::funding_history` (Hyperliquid, mock),
   `funding` (adapter, compute, ingester, store, two routes), `meetings` (ECB and BoJ readers,
   ingester, store, `MEETINGS`, `mock::meetings`), the calendar's bank decisions and `partial`,
   the outlook's funding factors, weights and score (`context-2`), slots, migration
   `market-migrations/0005_funding_and_meetings.sql`, tests. Done.
7. Phase three, web (stacked pull request): the lean on every Markets card with its factor
   breakdown, a Funding tab with its chart, funding in the market detail, the banks' decisions in
   the calendar and a badge when some dates are missing, browser tests. Done.
8. Confirm the first positioning fill and a funding run's CPU in production. Done on 2026-12-11
   ([figures](stream-reads.md#production-reading-2026-12-11)). Both families are filled to the
   latest week (2026-12-01): ten markets hold 159 weeks from 2023-11-21, Solana and XRP 72 and 69
   weeks from 2025-07-22, where their CFTC data begins, and both sources are fresh with no
   failure. A funding run's CPU
   was read the same day:
   190 runs after #240, P50 28.3 ms, P99 99.8 ms, at most 103 ms, none cut or failed. Bringing a statistics run under 10 ms is no
   longer needed: Workers Paid does not cut it there
   ([ADR 0022](../../decisions/0022-workers-paid.md)), and #240 raised the caps sized for that limit.

Steps 1 to 7 merged in #222 and #223 (phases one and two) and #233 and #234 (phase three). CI run
48481011473 on `f30ce44` passed.

## Decisions

- Slots of the per-minute cron rather than new triggers: minute 3 and 33 positioning, 13, 23, 43
  and 53 statistics. Each runs alone in its invocation.
- Positioning stores raw weekly figures and computes nets, percentiles and crowding on read.
- At most 1,500 positioning rows a family a day, enough for a first fill in one day.
- Statistics one market a run: two candle requests fit an invocation, 73 markets do not.
- The calendar lives in code until 2027-12-01. ECB and BoJ dates are read from their sites and
  shown without credit (owner, 2026-12-09).
- Funding: one market a run on six minutes an hour, the latest 500 hours then 500 older a visit up
  to 90 days, one compact row per market with its summary beside it.
- The lean is shown with its factors and weights. Nothing outside the page reads it; revisit when
  trading or risk controls arrive.
- Explained rules for the outlook, contrarian on crowding, capped at 60.

## Validation

- `cargo test --workspace`, including `tests/context.rs` (positioning fills in bounded runs and
  rests, failures recover, routes place each market and mark staleness, statistics a market a run
  and through an outage, a bounded calendar, the outlook per market) and `tests/write_budget.rs`.
- `node --test tests/harness/intelligence.test.mjs` runs the new statements over the real
  migrations.
- Native timing (release build, 2026-12-08): parsing 100 report rows 0.14 ms, computing one
  market's statistics 0.4 ms, about 0.6 ms of JSON per 1,500 candles.
- `pnpm dev` with real CFTC and Hyperliquid data on 2026-12-08: both families filled to the week
  to 2026-12-01 once the daily cap was raised, and statistics were computed for the first markets
  in turn.

Phase three (2026-12-09): `cargo test --workspace`, including `tests/funding_meetings.rs` (funding
fills in bounded runs and backfills to 90 days, bad settlements are left out, an outage keeps the
stored rates, routes and staleness, the banks' pages read once a day and kept through rejected,
malformed and oversized pages, the calendar's bank decisions and its partial flag, the lean's
weights adding up to its score) and `tests/write_budget.rs` (43,252 of 50,000 rows a day).
`node --test tests/harness/intelligence.test.mjs` covers the new statements. Native timing (release
build): a full funding run 0.53 ms, a real bank page 0.06 ms. At the 20 times ratio production
showed for statistics, a funding run would use about 11 ms in the Worker. The real ECB and BoJ pages read on
2026-12-09 parse into 18 and 16 decisions, including one first day the ECB's page leaves unmarked.

## Risks

- A statistics run uses about 44 ms of CPU in production against about 2 ms natively. Workers Paid
  ([ADR 0022](../../decisions/0022-workers-paid.md)) no longer cuts it at 10 ms, and it stays far
  under the API's `limits.cpu_ms`, but it is CPU every run spends. Fewer candles per run is the
  first cut if the CPU budget tightens.
- The CFTC may change a dataset's columns. Rows that fail the checks are counted and skipped, and
  the source's status shows it.
- The published schedules need a yearly update in code. The banks' pages may change their markup:
  a page that yields no meeting is recorded as malformed and the last meetings stay.
- Funding runs take eight minutes an hour from the market ingester; a CPU measurement of the old
  cadence counts more ingester runs. A funding run may use about 11 ms in the Worker if it scales as
  statistics did, well under `limits.cpu_ms`. Watch `funding_ingested` for its CPU.
