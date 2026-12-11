# Alert job CPU with few alerts

Owner: Dexera maintainers | Reviewed: 2026-12-11

## Objective

Cut the CPU of a run of the per-minute alert job ([ADR 0023](../../decisions/0023-alerts-every-minute.md))
when few alerts are armed, without weakening it: every armed alert is still evaluated every minute
against fresh prices, with the recent minutes' highs and lows, the `dexera-alerts` ledger and its
fail-closed behaviour. In scope: what a run reads of the catalog and of Hyperliquid. Out of scope:
the alert rules, the writes and the tab checks.

## Context

Production on 2026-12-11, 1,808 runs with one alert armed: 44.4 ms of CPU at P50, 71.8 at P90,
129.5 at P99 and 182 at most; 2.6 ms at P50 with none. ADR 0023 expected a quarter of the local
figure (about 10 ms); production costs about what local does. One alert therefore spent about
1.9 million ms a 30 day cycle, 6% of what Workers Paid includes
([budgets](../../engineering/deployment.md#plan-and-budgets)), and each run read the whole stored
catalog (`market_instruments`, 213 rows). The cost was fixed per run, not per alert.

## Acceptance criteria

- A run with one armed price alert reads one catalog row and the mid prices, and no statistics.
- The other metrics read only the statistics of their kind of market (perpetual or spot).
- Prices stay fresh each minute (mid prices are cached a second), price alerts keep their recent
  highs and lows, and a run with no price at all still logs `alert_job_blind` and writes expiries.
- Local CPU of a run with one alert falls by at least half; 10,000 alerts cost no more than before.
- `pnpm check` passes.

## Where a run's CPU went

Measured with the release Worker under `pnpm dev` (`DEXERA_SCHEDULE=0`, local D1, 199 stored
markets, real Hyperliquid), triggering the alert cron by hand with a pause between runs so
Hyperliquid's 1,200 weight a minute is never passed (no 429 in any measured batch). Two readings:

- **Whole local runtime**, as ADR 0023 measured: the CPU time of the Worker's `workerd` processes
  over 20 runs (8 at 10,000 alerts), less the same span idle. It includes D1's SQLite and outbound
  TLS, which production does not bill.
- **The isolate's share**, from V8's sampling profiler through the inspector at 50 µs: samples in
  the run times the interval. The profiler drops samples, so the absolute figure is low, but the
  shares and the ratio between versions hold.

With one alert, before the change, by share of the isolate's samples: reading Hyperliquid's
`metaAndAssetCtxs` (73 KB) and `spotMetaAndAssetCtxs` (370 KB) with `allMids` (25 KB) took about
60%, most of it building a generic JSON value (the reply went through JavaScript's `JSON.parse`,
then `serde_wasm_bindgen` into `serde_json::Value`, then into the types). Reading the whole stored
catalog took about 6%, the one candle read 3 to 5%, the alert reads about 3%; the rest is the
runtime's own glue around `fetch` and D1. The runtime's start is not in a run's samples.

## Options

| Option                                           | Judgement                                                                                                                                                                                 |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parse replies from text into the types           | Chosen. Skips the JavaScript object and the generic value; serves every Hyperliquid read, the API's too                                                                                   |
| Read only what the armed alerts need             | Chosen. A price is a mid price; statistics only for the kinds of market whose tickers are needed, and the spot reply's metadata is skipped                                                |
| Read only the watched markets' catalog rows      | Chosen. One indexed row a market instead of 213, the same stored catalog decides what is listed                                                                                           |
| Prices from what the ingester stores each minute | Rejected. The ingester stores no price each minute (`lean` stores 1h and longer candles); storing them adds a writer and D1 writes for a value Hyperliquid gives for 2 weight             |
| Share or cache across the minute                 | Rejected. Each run builds its own adapter and needs every value fresh each minute: a cache kept across runs would rarely hit inside its minute, and an older one would weaken correctness |
| Skip range reads far from any level              | Rejected. A spike that crosses a far level and comes back would go unseen; the read is one request a market                                                                               |

## Done

- `Transport::info` returns the reply's text, which `serde_json` parses straight into the types.
- `MarketData::quotes(prices, tickers)` replaces the job's `tickers`: the Hyperliquid adapter
  reads the watched markets' rows (`MarketStore::instruments_of`, `MARKET_INSTRUMENTS_OF`), the mid
  prices, and `metaAndAssetCtxs` or `spotMetaAndAssetCtxs` only for markets asked for a ticker or a
  price with no mid. Failing statistics leave out only the tickers that need them; no mid prices
  leave the run blind as before. The job's candle reads find their markets in the same rows.
- Spot contexts read without `#[serde(flatten)]`.
- Tests: `market::hyperliquid::tests::quotes_*` and `a_price_with_no_mid_comes_from_its_statistics`
  (requests made, no whole catalog read, delisted markets left out, failures);
  `tests/harness/stream-reads.test.mjs` bounds the rows of the new statement.

## Measured (2026-12-11, local)

| Case                 | Whole runtime before | After    | Isolate samples before | After  |
| -------------------- | -------------------- | -------- | ---------------------- | ------ |
| No armed alert       | 8.5 to 11 ms         | the same | not changed            |        |
| One price alert      | 37 to 40 ms          | 17 ms    | 7.3 ms                 | 1.9 ms |
| 10,000 alerts, quiet | 100 ms               | 84 ms    | 13.7 ms                | 9.7 ms |

The 10,000 alerts are 100 accounts of 100 on 48 markets (40 perpetuals, 8 spot), 63% price and
the rest every other metric, so both statistics replies are read; that case gains from the parsing
alone. A run with no alert runs no new code.

**Expected in production.** One alert: about 13 to 20 ms a run (13 if production follows the
isolate's share, 20 if it follows the whole runtime as it did before), about 0.6 to 0.9 million
ms a 30 day cycle, 2 to 3% of what is included, from 6%. 10,000 quiet alerts: about 85 ms a run,
about 3.7 million ms a cycle, 12%, from about 17%. Hyperliquid weight with one price alert: 22 a
run (mid prices and one candle read) instead of 62; at 10,000 alerts unchanged at about 442. D1:
a run reads a few rows a watched market instead of 214 (the state row and the catalog), about
300,000 fewer rows a day with one alert.

## Validation

- `cargo test -p dexera-api --lib market::hyperliquid`: 35 passed.
- `node --test tests/harness/stream-reads.test.mjs`: 10 passed.
- `pnpm check`: passed.

## Remaining

- Read the job's CPU from Workers Logs after the deploy, with one alert and with none, and replace
  the expected figures above, ADR 0023's and `deployment.md`'s; then move this plan to `completed/`.
- At 10,000 alerts the remaining cost is the statistics replies and the 20 candle reads; revisit
  if production nears that scale.
