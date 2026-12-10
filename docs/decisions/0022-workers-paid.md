# ADR 0022: Workers Paid, within what it includes

Owner: Dexera maintainers | Reviewed: 2026-12-09

Status: accepted on 2026-12-09 by the owner, who subscribed the account to Cloudflare's Workers Paid
plan ($5 a month). Supersedes the free plan parts of [ADR 0003](0003-cloudflare-hosting.md) and the
owner's 2026-11-28 decision to stay on the free plan ([ADR 0011](0011-hyperliquid-market-data.md),
amended). Lifts the CPU reason of [ADR 0012](0012-passwords-off-on-free-plan.md), and the budgets
of [ADR 0016](0016-rate-limits.md), [ADR 0018](0018-read-only-wallets.md),
[ADR 0019](0019-news-ingestion.md) and [ADR 0020](0020-market-context-sources.md) that cite free plan
figures now read against [the budgets](../engineering/deployment.md#plan-and-budgets).

## Context

The free plan allows 10 ms of CPU an invocation. Cloudflare tolerated overruns, then stopped:
`exceededCpu` cut 58 of 231 API calls (25%) on 2026-11-29, 114 on 2026-12-01 and 33 on 2026-12-09,
each time while a tab kept the alert stream open (110 to 270 ms of CPU a full stream). Every
scheduled job but positioning runs over 10 ms at its median (the catalog minute and statistics about
40 ms, news 14 ms), and a password hash needs about 17 ms, which is why passwords are off. D1 capped
the account at 100,000 rows written a day; on 2026-11-28 the ingester spent that in 20 minutes and
every write failed until midnight UTC, sign-in included
([stream reads](../plans/completed/stream-reads.md)).

Workers Paid (read 2026-12-09 on Cloudflare's pricing and limits pages): 10 million requests and 30
million CPU milliseconds included a month, then $0.30 a million and $0.02 a million; 30 s of CPU an
invocation by default, 5 minutes at most (15 for a cron of an hour or more); 10,000 subrequests an
invocation; 1,000 cron triggers an account. D1: 25 billion rows read, 50 million written and 5 GB
stored included, then $0.001 and $1.00 a million and $0.75 a GB-month; 1,000 queries an invocation;
10 GB a database; 30 days of Time Travel. R2 keeps its free allowance (10 GB, 1 million Class A and
10 million Class B operations a month).

Cloudflare has no hard cap on D1 or R2. Its Spend Management (beta since 2026-11-13, Billing, Spend
limits) caps Workers requests and CPU, account-wide, in dollars of overage after what is included.
At the limit it rejects every Worker invocation with error 1103, crons, queues and service bindings
included, until the next billing cycle or until the limit is raised. Static assets still serve.
Enforcement lags by minutes, so spending can pass the limit slightly.

## Decision

- **Workers Paid, with no overage.** Dexera stays inside what the subscription includes. The owner
  set the Workers spend limit to $0.01 and a usage based billing notification at $7. The spend
  limit is the account's backstop; Dexera's own caps are the first line.
- **Budgets per billing cycle, in one place.** `apps/api/src/plan.rs` holds each allowance, the
  cycle's start day (`CYCLE_START_DAY`, the 12th, which the owner confirmed on 2026-12-10) and its
  margin. A cycle's budget is the margin of what is included; a day's is
  that over the cycle's days. Workers requests and CPU keep 85%, since passing them takes
  production down for the rest of the cycle; D1 and R2 keep 90%, enforced by Dexera's guards. The
  [budgets section](../engineering/deployment.md#plan-and-budgets) states the derivation and the
  expected use; other documents link to it rather than repeat its figures.
- **Guards that fail closed.** The scheduled jobs and picture saves count what they write in a
  daily ledger (`apps/api/src/budget.rs`, the account database's `write_budget`); a job counts the
  rows D1 reports written, indexes included, during its run and at its end. The daily cleanup's
  deletes have a ledger of their own. A ledger at its day's budget stops its writers until the next
  UTC day; a count that cannot be read, added to or known stops them too. They log once at 75% of
  the day's or the cycle's budget and once at the day's.
- **Switches without a deploy.** `PAUSE_SCHEDULED_JOBS` and one `PAUSE_*` per job, set as Worker
  secrets, stop scheduled work at its next run.
- **CPU ceilings.** Each Worker sets `limits.cpu_ms` near its measured need (750 ms for the API,
  1,000 ms for the web Worker), never the 30 s default, so a runaway invocation costs a bounded
  amount.
- **Cheap, bounded designs stay the rule.** Dexera pays for headroom, not for waste. Paid limits
  remove workarounds that existed only for the free plan; bounds that are still good design stay,
  now as Dexera's own constants rather than the plan's.

## Consequences

The CPU cuts stop: a stream or job up to the Worker's ceiling runs to its end. Writes no longer
fail account-wide at 100,000 rows a day; the guards stop background writers well before what is
included. The free plan's 50 queries and 50 subrequests an invocation no longer bound streams: their
bounds (`sse::QUERIES`, `sse::FETCHES`) are Dexera's own, kept short so each invocation's CPU stays
far under its ceiling. The ingester's cron multiplexing stays (one job an invocation, spread over the
hour). Market history stays `lean` until the market migration and backfill, whose worst case the
budget would stop. Passwords stayed off until the owner decided; they are back on since
[ADR 0024](0024-passwords-back-on.md), whose hash measured well under the ceiling.

The tightest allowance is CPU. A tab that keeps the alert stream open uses about 2.7 ms a second,
about 233,000 ms a day, so about three and a half tabs open all day spend a day's CPU budget. An
idle day spends about a tenth. When CPU passes about half, alert evaluation has to leave the
per-tab stream (the always-on runtime in [open decisions](open.md)) or slow down, before the spend
limit stops every Worker. [ADR 0023](0023-alerts-every-minute.md) did so on 2026-12-09: a job evaluates
alerts once a minute and tabs only check, at fourteen to fifty times less CPU than a stream.

Data in D1 can be restored for 30 days rather than seven. Requests that Cloudflare blocks before a
Worker runs (its DDoS protection, the edge rate limiting rule, any WAF rule) are not billed; every
other request is, the API's own rate limit refusals included.

## Alternatives considered

- **Stay on the free plan.** Every cut drops an alert stream or a page, and the jobs depend on a
  tolerance Cloudflare withdrew. Passwords stay off for a reason unrelated to the product.
- **Spend past what is included.** The owner wants $5 a month; the spend limit at $0.01 makes
  overage an outage rather than a bill.
- **Rely on the spend limit alone.** It does not cover D1 or R2, and tripping it takes every Worker
  down for up to a cycle. Dexera's guards stop one writer instead.

## References

- [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and
  [limits](https://developers.cloudflare.com/workers/platform/limits/)
- [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and
  [limits](https://developers.cloudflare.com/d1/platform/limits/)
- [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- [Spend management](https://developers.cloudflare.com/workers/platform/spend-management/) and
  [billing spend limits](https://developers.cloudflare.com/billing/manage/spend-management/)
