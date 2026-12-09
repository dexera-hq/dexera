# Intelligence market context

Owner: Dexera maintainers | Reviewed: 2026-12-09

## Objective

Give Intelligence the context behind a market's moves beyond news: where large speculators stand
in futures (positioning), how the market usually behaves at this time of year and how restless it
is now (seasonality and volatility), what is scheduled (the calendar), and one outlook per market
that puts them beside the day's news. Each source is an adapter behind the source model of
[ADR 0019](../../decisions/0019-news-ingestion.md), generalized in place
([ADR 0020](../../decisions/0020-market-context-sources.md)).

Out of scope: paid sources, models, sources whose terms require attribution, and any use of the
outlook in trading.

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
6. Open: show that the first positioning fill is complete (both families to the latest week; an
   analytics token cannot read the rows), and bring a statistics run under 10 ms or record why it
   may exceed it, then move this plan to `completed/`.

## Decisions

- Slots of the per-minute cron rather than new triggers: minute 3 and 33 positioning, 13, 23, 43
  and 53 statistics. Each runs alone in its invocation.
- Positioning stores raw weekly figures and computes nets, percentiles and crowding on read.
- At most 1,500 positioning rows a family a day, enough for a first fill in one day.
- Statistics one market a run: two candle requests fit an invocation, 73 markets do not.
- The calendar lives in code until 2027-12-01. ECB and BoJ dates are excluded (their terms ask for
  attribution).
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

## Risks

- A statistics run uses about 44 ms of CPU in production, four times the free plan's limit, against
  about 2 ms natively. Cloudflare has not cut one yet. Fewer candles per run is the first cut.
- The CFTC may change a dataset's columns. Rows that fail the checks are counted and skipped, and
  the source's status shows it.
- The published schedules need a yearly update in code.
