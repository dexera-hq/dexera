# ADR 0023: Alerts evaluated every minute, with or without a tab

Owner: Dexera maintainers | Reviewed: 2026-12-09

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

- **A job in the minute's invocation.** `budget::Job::Alerts` runs first in the invocation of the
  every-minute cron, then the minute's own job (`Job::every_minute`). Each job is gated and counted
  apart: its own switch (`PAUSE_ALERTS`) and ledger (`dexera-alerts`, a twentieth of the scheduled
  jobs' rows, as the account jobs' `dexera` now has). A cron of its own would add 1,440 requests a
  day for nothing the shared invocation cannot do.
- **Two indexed reads a run, whatever the number of alerts.** The job groups the armed alerts by
  market, metric and side from a covering index (`alerts_armed`), reads those markets' tickers in
  the one shared read, then reads only the alerts whose state may change: a level the minute reached
  on the side they could cross to, no side yet (`alerts_unsided`) or an expiry (`alerts_expiring`).
  A quiet minute reads no alert row. The rules stay `evaluate` and `AlertMetric::rule`, applied to
  each alert read, with the refire interval, expiry, revision-guarded writes and delisted markets as
  before.
- **The minute's high and low, for price.** The run reads the closed previous minute's 1m candle of
  at most 20 markets (400 weight), those whose nearest armed price level is closest to the price,
  and evaluates their price alerts against the far extreme, then the current price, so a spike that
  crosses a level and comes back within the minute still fires, at its extreme. Other markets'
  price alerts, and the metrics with no high or low (24 hour change, volume, open interest,
  funding), are evaluated at their current value. `armed_at` keeps a minute's extreme from firing
  an alert armed after that minute opened.
- **Bounded writes.** A run writes at most 250 alerts, the least recently changed first; what waits
  is evaluated again the next minute. No ticker at all while alerts are armed means the source is
  down: the run writes nothing and logs `alert_job_blind`.
- **Tabs only check.** The stream is gone. A tab asks `GET /v1/alerts/changes` with the version it
  last saw: every 15 s while visible, every 60 s while hidden, and at once when it regains focus or
  visibility. A quiet check reads the session and the account's version; a moved version returns the
  alerts and the notifications after the tab's cursor. The version moves with every notification, so
  chat mentions reach a visible tab within 15 s, or at once on focus. The tab check runs no rules
  and writes nothing.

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
A day past it stops the job until the next UTC day, as every ledger does; the warning at 75% is the
signal to raise its share from a production reading. Read the figures again from production after a
cycle.
