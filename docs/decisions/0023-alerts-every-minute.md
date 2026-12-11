# ADR 0023: Alerts evaluated every minute, with or without a tab

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: accepted on 2026-12-09 by the owner, who asked for alerts to be evaluated on the server
every minute, with the app closed, in place of the per-tab alert stream. Resolves the alerts part
of the always-on workload runtime in [open decisions](open.md); automation and strategies keep
that row open. Amends [ADR 0011](0011-hyperliquid-market-data.md) (the alert stream's ticker reads)
and the consequences of [ADR 0022](0022-workers-paid.md).

## Context

Alerts were evaluated by an SSE stream each open tab held: every second it read the person's armed
alerts, the tickers of their markets and the notifications, and wrote what fired. An alert fired
only while one of its owner's tabs was open, and each such tab cost about 2.7 ms of CPU a second,
about 233,000 ms a day. Three and a half tabs open all day spent a day's CPU budget, the plan's
tightest allowance ([budgets](../engineering/deployment.md#plan-and-budgets)).

The API Worker already runs a cron every minute (the market ingester), with `limits.cpu_ms` 750 and
1,000 D1 queries an invocation. Hyperliquid allows 1,200 weight a minute an IP: the ingester spends
about 150, the shared ticker read 42, and a 1m `candleSnapshot` costs 20.

## Decision

- **A job with an invocation of its own.** `budget::Job::Alerts` runs every minute on its own cron
  (`*/1 * * * *`, `budget::ALERTS_CRON`, beside the ingester's `* * * * *`), so its CPU time, a
  panic or the 750 ms cap cuts only its own run and never the market sync. It is gated and counted
  apart: its own switch (`PAUSE_ALERTS`) and ledger (`dexera-alerts`, a twentieth of the scheduled
  jobs' rows, as the account jobs' `dexera` now has). The cron adds 1,440 requests a day, about
  0.4% of the 10 million a month Workers Paid includes.
- **Two indexed reads a run, whatever the number of alerts.** The job groups the armed alerts by
  market, metric and side from a covering index (`alerts_armed`), reads those markets in one
  shared read (`MarketData::quotes`, amended below), then reads only the alerts whose state may change: a level the recent
  minutes reached on the side they could cross to, an expiry (`alerts_expiring`), or no side yet
  (`alerts_unsided`) on a market and metric that has a value. A quiet minute reads no alert row.
  Alerts with no side and no expiry are read after every other, so ones that cannot change (on a
  delisted market, or sitting on their level) never fill a run's 1,000 and starve the rest. The
  rules stay `evaluate` and `AlertMetric::rule`, applied to each alert read, with the refire
  interval, expiry, revision-guarded writes and delisted markets as before.
- **Recent highs and lows, for price.** The run reads the last five closed 1m candles of at most 20
  markets in one request each (400 weight), those whose nearest armed price level is closest to the
  price. A price alert counts only the minutes that opened after it was last written (its side seen,
  or armed), and for an every-time alert after its cooldown, so the extreme always came after the
  side it is compared with. It is evaluated against the far extreme of those minutes, then the
  current price: a spike that crosses a level and comes back still fires, at its extreme, and an
  alert a run could not write fires on the next from the minute it missed, for up to five minutes.
  Other markets' price alerts, and the metrics with no high or low (24 hour change, volume, open
  interest, funding), are evaluated at their current value.
- **Bounded writes.** A run writes at most 250 alerts, the ones that fired first; a side that moved
  or an expiry waits a minute. No ticker at all means the source is down: the run writes expiries
  alone, which need no value, and logs `alert_job_blind`. Prices without the statistics the other
  metrics need evaluate the price alerts and log `alert_job_tickers_blind`.
- **Tabs only check.** The stream is gone. A tab asks `GET /v1/alerts/changes` with the version it
  last saw: every 15 s while visible, every 60 s while hidden, and at once when it regains focus or
  visibility. A quiet check reads the session and the account's version; a moved version returns the
  alerts and the notifications after the tab's cursor. The version moves with every notification, so
  chat mentions reach a visible tab within 15 s, or at once on focus. The tab check runs no rules
  and writes nothing. The tab shows an alert past its expiration as expired at once, from its
  `expires_at`, whether or not the job has written it.

## Consequences

Alerts fire with every tab closed. A trigger reaches a visible tab within about 75 s of the price
crossing (the minute, the run and a check), and at once on focus after the run; that is the
trade-off for not evaluating every second. A mention takes up to 15 s instead of about a second.

Measured locally on 2026-12-09 at 100 accounts of 100 alerts (`pnpm dev`, real Hyperliquid),
counting the whole local runtime's CPU, D1's SQLite and outbound TLS included, which production
does not bill to the Worker. The market ingester measured the same way takes about four times its
production CPU.

| Case                     | Local CPU a run             | Production, at a quarter | D1                                   |
| ------------------------ | --------------------------- | ------------------------ | ------------------------------------ |
| No armed alert           | about 4 ms                  | about 1 ms               | one index read                       |
| One alert                | about 42 ms                 | about 10 ms              | a few rows                           |
| 10,000 alerts, quiet     | 118 ms mean, 190 ms at most | about 30 ms              | about 10,000 index entries, 0 alerts |
| 10,000 alerts, 5% firing | 360 to 490 ms               | about 120 ms             | 250 writes, 11 rows a trigger        |
| A quiet tab check        | about 2.9 ms                | under 1 ms               | the session and the version          |

At 10,000 armed alerts the job spends about 1.3 million CPU ms a 30 day cycle, about 4% of what is
included (17% if production cost what the whole local runtime does), and reads about 430 million
rows, about 2% of D1's reads. A tab visible all day spends about 4,000 to 17,000 ms a day on checks,
fourteen to fifty times less than its stream did, with the same four requests a minute. Writes stay
within the `dexera-alerts` ledger: about 54,000 rows a day in a 31 day cycle, about 4,900 triggers.
A day past it stops the job until the next UTC day, as every ledger does: alerts then fire for
nobody, and each skipped minute logs `scheduled_job_over_budget`. The warning at 75% is the signal
to raise its share from a production reading. Read the figures again from production after a
cycle.

## Amendment (2026-12-11): read only what the armed alerts need

Production read 44 ms of CPU a run at P50 with one alert armed, not the quarter of local assumed
above: about 1.9 million ms a 30 day cycle, 6% of what is included, and each run read the whole
stored catalog. The cost was fixed per run. Most of it was reading Hyperliquid's two statistics
replies (about 470 KB) through a generic JSON value, then the 213-row catalog
([plan](../plans/active/alert-job-cpu.md)). A run now reads, through `MarketData::quotes`:

- the stored catalog's rows of the markets it watches alone (`MARKET_INSTRUMENTS_OF`), which still
  decide what is listed;
- the mid prices (2 weight, a second old at most), which are all a price alert needs;
- `metaAndAssetCtxs` or `spotMetaAndAssetCtxs` (20 weight each) only for a kind of market with an
  alert on another metric, or a price with no mid, skipping the spot reply's metadata.

Replies are parsed from text straight into their types, for every Hyperliquid read. Failing
statistics leave out only the values that need them; no mid prices still leave the run blind. The
rules, the recent highs and lows, the writes and the ledger are unchanged.

Measured locally on 2026-12-11 the same way as the table above (whole runtime, release Worker,
real Hyperliquid, runs a few seconds apart):

| Case                 | Before       | After    |
| -------------------- | ------------ | -------- |
| No armed alert       | 8.5 to 11 ms | the same |
| One price alert      | 37 to 40 ms  | 17 ms    |
| 10,000 alerts, quiet | 100 ms       | 84 ms    |

The isolate's own share, from the profiler, fell from 7.3 to 1.9 ms with one alert and from 13.7
to 9.7 ms at 10,000 alerts on 48 markets of both kinds. Expected in production: about 13 to 20 ms a
run with one alert, 2 to 3% of the included CPU a cycle, and about 12% at 10,000 quiet alerts. One
price alert spends 22 Hyperliquid weight a run instead of 62. Read the production figures after
the deploy.

The figures above were measured with the job in the ingester's invocation and one candle a market;
its own invocation adds the runtime's start, and five candles a request add parsing only. Each
invocation now stays under the 750 ms cap on its own even at the local figures.
