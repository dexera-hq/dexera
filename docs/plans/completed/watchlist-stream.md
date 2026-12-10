# Watchlist prices on a stream

Owner: Dexera maintainers | Reviewed: 2026-12-10

Since 2026-12-09 the account is on Workers Paid ([ADR 0022](../../decisions/0022-workers-paid.md));
the free plan figures below now read against [the budgets](../../engineering/deployment.md#plan-and-budgets).
The stream's bound on provider requests is Dexera's own (`sse::FETCHES`).

## Objective

A visible watchlist polled every 5 seconds. Cut its requests and D1 reads on the free plan without
making prices older, writing more, or reading Hyperliquid more often.

## Acceptance criteria

- One visible list all day: under 2% of 100,000 requests and under 0.5% of 5 million rows read.
- Prices every 5 seconds, kept on screen through edits, reconnects and hidden tabs.
- A stream stays within 50 D1 queries and 50 requests, belongs to its session, and writes nothing.

## What one poll cost

Two Worker invocations (web, then API through the service binding), 2 D1 queries of 3 rows, and one
Hyperliquid request, plus 2 each minute for statistics and one row for the catalog. Cloudflare bills
[one request](https://developers.cloudflare.com/workers/platform/pricing/#service-bindings) for the
pair: "Requests made from your Worker to another worker via a Service Binding do not incur
additional request fees." It does not say so of the free plan's daily count in particular, so the
target also holds with each pair counted twice. The earlier 17,280 requests and 52,000 rows are
right as a bound: a poll waits 5 seconds after its answer, so a slow answer means fewer.

## Options

| Option                              | Requests a day | Why                                                                                                                                   |
| ----------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Keep polling                        | 17,280         | 17%                                                                                                                                   |
| Slower when quiet                   | over 8,600     | Misses 2% unless prices come every 45 seconds                                                                                         |
| One feed shared by a browser's tabs | 17,280         | Nothing for one tab; a frozen leader silences the others                                                                              |
| On the alert stream                 | about 0 more   | Reads no prices without alerts; every edit or switch reopens it and reads every alert again, and a list's failures would reach alerts |
| On the market stream                | about 0 more   | None for a delisted market; does not check its session; 10 minutes of prices pass 50 requests                                         |
| **A stream of its own**             | 864            | Chosen. Reads its list once per 100 seconds; independent of alerts                                                                    |

The stream costs under 1% more than the cheapest, and no other stream pays for it. It sends 20
prices and ends when the 21st is due. It makes about half as many provider reads as an alert
stream, and needs no client clock to pace it.

## Measured

Release Workers under `wrangler dev` (workerd, local D1, 199 markets, 20 in the list, real
Hyperliquid data), every statement's `meta` and every `fetch` counted by a wrapper. API alone, five
minutes each, on a loaded machine; a read of Hyperliquid takes about a second from there. These are
local figures, not a production bill.

| Over about 300 s            | Polling | Stream |
| --------------------------- | ------- | ------ |
| Requests                    | 46      | 3      |
| D1 queries                  | 96      | 29     |
| Rows read                   | 142     | 32     |
| Rows written                | 0       | 0      |
| Hyperliquid requests        | 62      | 63     |
| Prices received             | 46      | 51     |
| Between prices, median (ms) | 6,012   | 6,004  |
| Between prices, 95% (ms)    | 10,053  | 6,782  |
| Process CPU, workerd (s)    | 0.91    | 0.75   |

| Per day           | Polling       | Stream, bound  | Limit |
| ----------------- | ------------- | -------------- | ----- |
| Requests          | 17,280 (17%)  | 864 (0.86%)    | 2%    |
| With both Workers | 34,560 (35%)  | 1,728 (1.7%)   | 2%    |
| Rows read         | 53,280 (1.1%) | 10,656 (0.21%) | 0.5%  |

A list that has no price (an outage, or delisted markets alone) ends its streams after 50 seconds,
because its reads may miss every cache: 1,728 requests (1.73%) and 14,100 rows (0.28%) a day.
With every Hyperliquid request failing, measured the same way: 50 second streams, 30 requests and
about 7 queries each, 1 row a minute for the catalog (10 a stream before the change below).

## Decisions

- **Provider requests are counted.** A read without prices is charged five requests and one with
  prices two, so no mixture of them passes 50.
- **`Rhythm::active`.** Polling streams read every second for a while after an event; every price
  is one, so the pace after an event is now each stream's own.
- **The catalog is read before the prices.** Beside them, a provider that failed fast dropped it
  before it was cached, and an outage read it at every poll.
- **Silence.** Prices come every 5 seconds, so 20 without one abort the stream (`unstalled`). A
  connection lost while a computer slept would otherwise hold old prices for good.
- **The quotes route is gone**, not kept beside the stream: there are no production users, so no
  open page needs it (AGENTS.md, no production users yet).

Changed for the person: another device's edit to the list reaches the stream within 100 seconds,
where a poll saw it in 5. The rows were always the page's own document, reloaded on focus, so it
shows only as a missing price. A session ended elsewhere is noticed within 15 seconds, as on every
stream, where a poll took 5.

## Validation

- `tests/harness/stream-reads.test.mjs` prices a day from the Worker's own SQL and pace and fails
  past either target. `apps/api/tests/watchlists.rs` holds the stream to that pace, one read of the
  list, its end when the next price is due, an outage inside 50 requests, owner isolation, sign out.
- `tests/e2e/watchlists.spec.ts`: one request brings every price and none polls; hiding the tab or
  panel ends it; returning opens one; an ended stream, a short limit, an error with Retry, a 401.
- `apps/web/tests/live-stream.test.ts`: the bounded wait and the silent stream.
- Cutting the stream to 3 prices fails the Rust tests, and to 40 seconds the harness.
- On 2026-11-30 `pnpm check` and `pnpm check:bundles` passed. The whole browser suite, two workers,
  load average about 30: 162 passed and 6 failed (chat, limits, assistant, logos). Those six and
  every watchlist case then passed together, 28 of 28. Earlier runs of the watchlist file under
  loads up to 68 failed in up to 8 of 26 cases, mostly on timeouts.
- After the quotes route was removed: `pnpm check` stopped at `market.test.ts`'s timeout test, known
  to be flaky (rate-limits plan); that suite then passed 36 of 36, `pnpm check:rust` passed, and the
  watchlist browser file passed 13 of 13 on rebuilt Workers.

## Remaining risks

- CPU per invocation (10 ms) is not measurable locally, and one invocation now does the work of 20
  polls. It does less than an alert stream's 38 reads, whose production CPU was not checked either.
  No `dexera-api` fetch was cut since #198 in a small sample
  ([production reading](stream-reads.md#production-reading-2026-12-01)). The 0.9% of requests estimate is
  untested: a list was read 3 times in 12 hours. A cut stream reopens at once.
- Whether D1 queries and external requests share one limit of 50 is unclear in Cloudflare's
  documentation. A stream makes about 35 of both together with prices, and about 37
  in an outage. One whose catalog was never stored could pass 50 of both in an outage: its last
  reads would find no price, and it would reopen. The catalog order under a failing provider is
  measured, not held by a test.
- Nothing was deployed. Safari, Firefox and a real sleeping computer were not tried.

## Closed (2026-12-10)

Every criterion is met and shipped. The stream replaced polling in #198
(`watchlists::watchlist_stream`, rate class `STREAM`), with the quotes route removed. It deployed
with `main`, and the [2026-12-01 reading](stream-reads.md#production-reading-2026-12-01) found no API
fetch cut after #198. The free plan's request and read targets now read against Workers Paid's
budgets ([ADR 0022](../../decisions/0022-workers-paid.md)). `apps/api/tests/watchlists.rs`,
`tests/harness/stream-reads.test.mjs`, `tests/e2e/watchlists.spec.ts` and
`apps/web/tests/live-stream.test.ts` hold it, and CI run 48481011473 on `f30ce44` passed. Safari,
Firefox and a sleeping computer remain untried.
