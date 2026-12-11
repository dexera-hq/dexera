# Economic calendar in Intelligence

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Objective

Upgrade Intelligence's Calendar tab into a full economic calendar comparable to Investing.com
([ADR 0027](../../decisions/0027-economic-calendar.md)): global macro releases with `Actual`,
`Forecast`, `Previous`, `Revised Previous`, country/currency/impact/sector filters, beat/miss
surprise indicators, an event detail dialog with an interactive historical Actual-vs-Forecast chart,
and a toggleable 6-week month grid, while preserving Dexera's crypto schedules and keeping `outlook`
catalysts untouched.

## Acceptance criteria

- `intel_economic_events` migration (`0006_economic_calendar.sql`) and exported SQL statements run
  cleanly in D1 with 0 rows written on unchanged upserts (`tests/harness/intelligence.test.mjs`).
- `Job::EconomicCalendar` (`*/6 * * * *`, `PAUSE_ECONOMIC_CALENDAR`) syncs active (`-1d..+7d`) and
  horizon (`-30d..+60d`) windows behind `SourceTransport`, bounded in `tests/write_budget.rs`.
- `GET /v1/intelligence/calendar` supports `countries`, `importance`, `sectors`, and `include_crypto`,
  deduplicating built-in macro placeholders on covered days and falling back cleanly when uncovered.
- `GET /v1/intelligence/calendar/events/{event_id}` returns up to 24 historical prints with per-isolate
  LRU caching and D1 fallback on upstream outage (`400` malformed id, `404` unknown id).
- Calendar tab renders the Investing.com-style table view by default, supports quick ranges, filters,
  search, cookie persistence, event detail dialog with SVG chart, and toggleable Month view on
  desktop and phone.
- `pnpm check`, `pnpm build`, and `pnpm smoke` pass.

## Steps

1. Migration `0006_economic_calendar.sql` and exported SQL in `intelligence::sql`. Done.
2. Domain types, `biquote.io` adapter, bounded ingester, D1 + memory stores, and deterministic
   `mock::economic`. Done.
3. Calendar route filters, deduplication, `/events/{event_id}` history route, `*/6 * * * *` cron,
   `budget::Job::EconomicCalendar`, and `tests/write_budget.rs`. Done.
4. Generated contracts (`pnpm contracts:generate`), Next.js proxy routes, and cookie persistence.
   Done.
5. Economic calendar UI (`calendar-model.ts`, `calendar-filters.tsx`, `calendar-table.tsx`,
   `calendar-detail.tsx`, updated `calendar.tsx` and `calendar.module.css`). Done.
6. Rust integration tests (`tests/economic_calendar.rs`), D1 harness tests, web unit tests, and
   Playwright E2E tests (`tests/e2e/intelligence-context.spec.ts`). Done.
7. ADR 0027 and repository documentation updates. Done.
8. Full `pnpm check`, `pnpm build`, and `pnpm smoke tests/e2e/intelligence-context.spec.ts`
   verification. Done.

## Validation

- `pnpm check`: passed (Biome, Prettier, architecture boundaries, docs, TypeScript, 118 harness
  tests, 38 client tests, Rust fmt/contracts/Clippy native+wasm32, all Rust unit and integration
  tests including `tests/economic_calendar.rs` and `tests/write_budget.rs`, 185 web unit tests).
- `pnpm build`: passed (Rust WASM Worker `dexera-api` release + `wasm-opt`, Next.js production
  build).
- `pnpm smoke tests/e2e/intelligence-context.spec.ts`: 10/10 passed across desktop and phone
  viewports.
