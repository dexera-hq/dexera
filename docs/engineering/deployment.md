# Deployment

Owner: Dexera maintainers | Reviewed: 2026-12-12

Production runs on Cloudflare ([ADR 0003](../decisions/0003-cloudflare-hosting.md)). A push to
`main` runs CI; when CI passes, the Deploy workflow runs `node scripts/deploy.mjs`:

1. Find the D1 databases named in `apps/api/wrangler.jsonc` (`dexera`, and `dexera-market` for
   stored market data), creating each on the first run, and create the `dexera-pictures` R2
   bucket the same way.
2. Apply each database's migrations (`apps/api/migrations`, `apps/api/market-migrations`) with
   `wrangler d1 migrations apply --remote`.
3. Sync `AUTH_SECRET` and `RESEND_API_KEY` to the `dexera-api` Worker.
4. Deploy `dexera-api` (Rust/wasm, private, no public route).
5. Build with OpenNext and deploy `dexera-web` on `usedexera.com`.
6. Poll `/api/health` on the web Worker's custom domain until the API reports ready.

The script stops before changing anything if a required secret is missing or malformed. Only the
commit at the tip of `main` deploys: when CI for an older commit finishes after a newer push, that
run skips, so production never moves backwards. The workflow can also be started by hand from
the Actions tab (`workflow_dispatch`) to redeploy `main`; it refuses other branches.

## One-time setup

Add these repository secrets (Settings › Secrets and variables › Actions). The repository is
public, so they can move to a `production` environment with required reviewers; none exists yet.

| Secret                  | Value                                                                     |
| ----------------------- | ------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | The account that owns the `usedexera.com` zone                            |
| `CLOUDFLARE_API_TOKEN`  | A token with the permissions below                                        |
| `AUTH_SECRET`           | A new random value, for example `openssl rand -hex 32`                    |
| `RESEND_API_KEY`        | A Resend key with sending access, ideally limited to `send.usedexera.com` |

```sh
gh secret set CLOUDFLARE_ACCOUNT_ID
gh secret set CLOUDFLARE_API_TOKEN
openssl rand -hex 32 | gh secret set AUTH_SECRET
gh secret set RESEND_API_KEY
```

API token permissions: Account › Workers Scripts: Edit, Account › D1: Edit, Account › Workers
R2 Storage: Edit, Account › Account Settings: Read, and for the `usedexera.com` zone: Workers Routes: Edit, DNS: Edit and
Zone: Read.

The edge's two rules ([ADR 0016](../decisions/0016-rate-limits.md)), the rate limiting rule on
`/api/auth/` and the custom rule that blocks scanners, are applied by hand, once and after they
change, with a separate short-lived token for the `usedexera.com` zone: Zone WAF: Edit and Zone:
Read.

```sh
pnpm firewall show                            # prints the rules as committed, no token
CLOUDFLARE_API_TOKEN=... pnpm firewall        # says whether the zone has them
CLOUDFLARE_API_TOKEN=... pnpm firewall apply  # makes it so
```

`usedexera.com` is attached to the web Worker as a custom domain. If the apex already has a
DNS record pointing elsewhere, remove it first or the deploy reports a conflict. Email is sent
from `Dexera <auth@send.usedexera.com>`; change `EMAIL_FROM` in `apps/api/wrangler.jsonc`.

The Resend domain is `send.usedexera.com`, so its records live one level below it. In the
`usedexera.com` Cloudflare zone (DNS only, not proxied) they are:

| Type | Name                     | Value                                                |
| ---- | ------------------------ | ---------------------------------------------------- |
| TXT  | `resend._domainkey.send` | The DKIM key shown for the domain in Resend          |
| MX   | `send.send`              | `feedback-smtp.eu-west-1.amazonses.com`, priority 10 |
| TXT  | `send.send`              | `v=spf1 include:amazonses.com ~all`                  |

Records at `resend._domainkey` and `send` belong to a bare `usedexera.com` Resend domain and do
not verify this one. `_dmarc.usedexera.com` is `v=DMARC1; p=quarantine;` and covers
subdomains; set up SPF and DKIM for any new sender on the domain before it sends. Until Resend shows the domain as verified, every send fails with
`403 validation_error`, logged as `resend_rejected`, and code requests answer
`503 email_unavailable`.

The post-deploy check reads `/api/health`, which proves the API Worker is configured but does
not touch D1, R2 or Resend. After a change to mail, storage or secrets, request a code on
`/login` (or `POST /api/auth/code` with an `Origin: https://usedexera.com` header and Resend's
`delivered@resend.dev` test address): `202` means D1 stored the code and Resend accepted it,
and `503 email_unavailable` means D1 worked but Resend refused the message.

## Operating

- **Logs:** Workers observability is enabled for both Workers. API events are JSON with
  matched routes and event names; emails, codes, tokens and IPs are not logged.
- **Rollback:** `wrangler rollback` in `apps/web` or `apps/api` restores the previous version.
  Migrations are forward-only; write a new migration to undo one. D1 Time Travel can restore data.
- **Secrets:** rotating `AUTH_SECRET` invalidates outstanding codes, client and login digests
  and private room passwords, but not sessions or account passwords (Argon2id uses no pepper). To end every session, delete the rows in the `sessions` table.
- **Market ingester:** a cron every minute copies Hyperliquid's catalog and closed candles into
  `dexera-market` (`market_synced`, `market_catalog_synced`; failures `market_sync_*`). It
  copies forward only, within a row budget a run set by `MARKET_HISTORY` (ADR 0011). Production
  keeps `lean` until the [market history](../plans/completed/market-history.md) migration and backfill.
- **Alert job:** every minute, on a cron of its own (`*/1 * * * *`) so its invocation is apart from
  the ingester's, the job evaluates every armed alert of every account
  ([ADR 0023](../decisions/0023-alerts-every-minute.md)): one indexed read of the armed alerts by
  market, the shared ticker read, the last five closed 1m candles of at most 20 markets for their
  highs and lows, then only the alerts a level was reached for, at most 250 writes, fires first
  (`alert_job_ran` with counts, `alert_triggered`; failures `alert_job_blind` when no ticker could
  be read, which still writes expiries, `alert_job_tickers_blind` when prices could be read but no
  other metric, `alert_job_failed`, `alert_job_write_failed`, and
  `alert_job_due_full` when more than 1,000 alerts were due). Tabs only check for changes, and show
  an expiry from the alert's own time. `PAUSE_ALERTS` stops it; armed alerts then wait, and fire on
  the first run after it resumes if their level is still crossed.
- **News ingester:** a cron every five minutes reads investingLive's feed into `dexera-market`
  (`news_ingested` with counts, then `news_source_failed` and `news_feed_*`). At most 20 stories a run
  and 300 a day, 21 rows each at most (6,588 a day worst case, about 2,000 typical, see
  [ADR 0019](../decisions/0019-news-ingestion.md)). Unset `NEWS` to stop it.
- **Use and budgets:** see [plan and budgets](#plan-and-budgets) below. Before the paid plan,
  idle use was measured locally on 2026-11-29: about 11,000 rows written a day, about 14% of the
  free plan's daily writes with five developers, and idle reads about 2% of its 5 million rows a day
  since #190 ([stream reads](../plans/completed/stream-reads.md); local figures too).
- **Read from production on 2026-12-01** (Cloudflare's GraphQL Analytics; figures in
  [stream reads](../plans/completed/stream-reads.md#production-reading-2026-12-01)): idle reads fell from
  about 62,000 rows an hour to about 3,700 after #190, in line with the 2% estimate, and daily writes
  stayed under 14%. Too few people used it to show what many tabs cost.
- **Read again on 2026-12-09** ([figures](../plans/completed/stream-reads.md#production-reading-2026-12-09)):
  five idle days read 1.7 to 1.8% and wrote 14.4 to 15.0%, and Intelligence adds about 1.5% of
  writes. Requests stayed under 8% a day, mostly scanners on the web Worker.
- **Read on Workers Paid, 2026-12-11** ([figures](../plans/completed/stream-reads.md#production-reading-2026-12-11)):
  the cycle so far used under 6% of every budget. 2026-12-10 used 22% of the day's CPU and under 2%
  of everything else. No run or request was cut and no ledger line was logged. The costliest
  scheduled run used 183 ms.
- **CPU before the paid plan:** the free plan allowed 10 ms a request. 58 `dexera-api` invocations
  were cut (`exceededCpu`) on 2026-11-29, 114 on 2026-12-01 and 33 on 2026-12-09, each time the
  alert stream after a tab kept it open back to back (110 to 270 ms a stream). Scheduled runs were
  not cut although most exceeded 10 ms: the catalog minute and the statistics job use about 40 ms
  at P50, news 14 ms. Passwords were off for that reason ([ADR 0012](../decisions/0012-passwords-off-on-free-plan.md)).
- **Passwords:** a password sign in measured 21 ms of CPU warm and 49 ms cold in local `workerd`, a
  change with the current password 39 ms ([ADR 0024](../decisions/0024-passwords-back-on.md)).
  In production (2026-12-11, one request each) a sign in used 94 ms and setting a password 80 ms,
  an eighth of `limits.cpu_ms`. Read their P99 again as people use them.
- **Wallet history:** migration 0009 enqueues linked wallets. A ten-minute cron claims one wallet
  and runs one sync step, sharing the interactive sync quota. An abandoned lease expires after two
  minutes. Check the remaining count with `SELECT COUNT(*) FROM wallet_history_backfills`.
  A provider failure leaves the job queued and logs `wallet_history_backfill_pending`.
- **Scheduled jobs:** each run is one job in its own invocation (alerts, market sync, news,
  economic calendar, positioning, statistics, funding, meetings, wallet history, cleanup). Each cron names its job (`budget::CRONS`, exported in
  `contracts/settings.json` and held to `wrangler.jsonc` by the deploy tests). A cron the build does
  not know runs nothing and logs `scheduled_cron_unknown`. Each job runs only while its switches are off and its ledgers
  are within the day's budget (`apps/api/src/budget.rs`). Lines: `scheduled_job_paused`,
  `scheduled_job_over_budget` (each run a used-up ledger skips), `write_budget_warning` (75% of the
  day's or the cycle's budget), `write_budget_reached` (the day's; the job waits for 00:00 UTC) and
  `write_budget_unreadable` (the count failed; the job does not run). See
  [cost incidents](#cost-incidents).
- **Cleanup:** a daily cron (03:17 UTC) deletes codes and password attempts older than a day,
  expired sessions, old chat join attempts and every market's 1m, 5m and 15m candles older
  than 90 days, and stories older than 90 days. Picture objects whose delete failed are logged
  (`avatar_object_orphaned`) and never served; nothing removes them yet. The 1m candles stored
  on 2026-11-28, before `lean`, expire from about 23 to 27 February 2027 at roughly 29,000 deletes a
  day. Read the `dexera-cleanup` ledger and the day's rows written then.
- **Pictures:** the R2 bucket is private; the API serves pictures only to signed-in people.

## Plan and budgets

The account is on Workers Paid ([ADR 0022](../decisions/0022-workers-paid.md)) and stays inside
what it includes. This section is the one statement of the budgets; the code's figures are in
`apps/api/src/plan.rs` (exported in `contracts/reads.json`), and other documents link here.

**Derivation.** A billing cycle starts on day `CYCLE_START_DAY` of each month (the 12th, which
Billing, Subscriptions shows for every subscription, confirmed on 2026-12-10). A
cycle's budget is the margin of what it includes; a day's is the cycle's budget over the cycle's
days (28 to 31), so the 31 day figures below are the smallest. Workers requests and CPU keep 85%:
the spend limit stops every Worker at the first cent of overage, and Cloudflare meters with a delay.
D1 and R2 keep 90%: no spend limit covers them, and Dexera's guards stop its writers there
(`apps/api/src/budget.rs`). The scheduled jobs may write 75% of D1's budget, seventeen twentieths
of it to `dexera-market` and a twentieth each to the alert job, the daily cleanup and the account
database's other jobs, leaving the rest to what people do.

| Resource           | Included a cycle | Margin | Cycle budget | Day (31 days) | Enforced by                      |
| ------------------ | ---------------- | ------ | ------------ | ------------- | -------------------------------- |
| Workers requests   | 10 M             | 85%    | 8.5 M        | 274,193       | Spend limit ($0.01), rate limits |
| Workers CPU        | 30 M ms          | 85%    | 25.5 M ms    | 822,580 ms    | Spend limit, `limits.cpu_ms`     |
| D1 rows read       | 25 B             | 90%    | 22.5 B       | 725.8 M       | Query bounds; nothing near       |
| D1 rows written    | 50 M             | 90%    | 45 M         | 1,451,612     | Ledgers for the jobs (33.75 M)   |
| D1 storage         | 5 GB             | 90%    | 4.5 GB       |               | Retention; read it monthly       |
| R2 Class A (saves) | 1 M              | 90%    | 900,000      | 29,032        | `dexera-pictures` ledger         |
| R2 Class B (reads) | 10 M             | 90%    | 9 M          | 290,322       | Behind Worker requests           |
| R2 storage         | 10 GB            | 90%    | 9 GB         |               | 64 KiB a picture, one an account |

Durable Objects, KV and Queues are not used. The scheduled jobs' ledgers split their 33.75 million
rows a cycle into 28.6875 million for `dexera-market`, and 1.6875 million each for `dexera-alerts`
(the alert job, about 4,900 triggers a day at 11 rows each), `dexera-cleanup` (the daily cleanup's
deletes from both databases) and `dexera` (925,403 and 54,435 each a day in a 31 day cycle).

**Expected use** against what is included, a 30 day cycle, from the
[2026-12-09 reading](../plans/completed/stream-reads.md#production-reading-2026-12-09) with a handful
of people:

| Resource        | Idle a day                                              | A cycle   | Share of included |
| --------------- | ------------------------------------------------------- | --------- | ----------------- |
| Requests        | 1,500 to 7,200 (scheduled runs about 1,730)             | ≤ 216,000 | ≤ 2.2%            |
| CPU             | scheduled about 28,000 ms, web and API about 60,000 ms  | 2.6 M ms  | about 9%          |
| D1 rows read    | about 90,000                                            | 2.7 M     | 0.01%             |
| D1 rows written | about 15,000 to 17,000                                  | 0.5 M     | about 1%          |
| D1 storage      | both databases stayed under the free plan's 500 MB each | ≤ 1 GB    | ≤ 20%             |
| R2              | a few saves, reads cached a year in the browser         | a handful | about 0%          |

The alert job's own cron adds 1,440 requests a day, about 0.4% of those included. Production cost
about what local does on 2026-12-11 (44 ms a run at P50 with one alert, about 6% of the included
CPU a cycle), so a run now reads only what its alerts need ([ADR 0023](../decisions/0023-alerts-every-minute.md),
amended 2026-12-11). Measured locally after that: 17 ms a run with one alert (from 37 to 40), about
2 to 3% a cycle expected in production; at 100 accounts of 100 alerts, 84 ms a quiet run (from
100), about 3.7 million ms a 30 day cycle, 12% of what is included, reading about 10,000 index
entries a run, 2% of D1's reads. Read the production figures after the deploy. A tab visible all day checks for alert changes four times a minute,
about 4,000 to 17,000 ms of CPU a day; it used to keep a stream open at about 233,000 ms. A visible
watchlist adds at most 1,728 requests a day. Read the figures again each cycle, and before any
public launch.

**Reading the cycle's use.** `pnpm usage` reads production, read-only, against these budgets: the
plan and the Workers spend limit, the cycle's Workers requests and CPU, D1 rows and storage per
database, R2 operations, each ledger's cycle and day, every scheduled job's CPU a run over the last
day, and the last day's failed invocations and warning and error lines. The budgets come from
`contracts/reads.json` (`budgets`, exported by `apps/api/src/plan.rs`). It exits 1 when anything
reaches 75% of its budget, Workers Paid is not active or no Workers spend limit is enabled. Use a
short-lived account token with only Account Analytics, Workers Observability, Billing and D1 Read:

```sh
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... pnpm usage
```

Run it each cycle (the 12th) and after a change to a job, a limit or a budget, and record what
matters in the plan or decision it measures. It prints aggregates only. Workers Logs keep about one
invocation in ten, so its log line counts are samples.

**Guards.** Each Worker caps an invocation's CPU (`limits.cpu_ms`): 750 ms for the API, about
twice its highest daily P99 (328 ms) and four times its costliest scheduled run (177 ms); a firing
alert minute, in its own invocation, takes about 120 ms in production terms at 250 writes; 1,000 ms
for the web Worker, about twice its highest daily P99 (538 ms). Startup is counted apart. Raise one
only from a production reading. The ledgers (`write_budget` in `dexera`) stop the scheduled jobs and
picture saves at their day's budget and fail closed: a count that cannot be read stops them, and
one that cannot be added, or that D1 did not report, holds the day as spent. Should D1 refuse that
mark too, the isolate holds the day in memory. Each scheduled invocation meters its stores, so a
job's ledgers count the rows D1 reports written to each database, indexes included, and add them
every 2,000 rows (`budget::FLUSH_ROWS`) and at the run's end: a run the CPU limit stops loses at
most that. The cleanup's deletes count under `dexera-cleanup`, so a backlog never stops the jobs
that write. It deletes candles 5,000 at a time (`budget::CLEANUP_CHUNK`) and reads its ledger
between chunks and steps, leaving the rest for the next day. A ledger is checked before a run and
added to during and after it, so overlapping runs (a cron still running when the next starts, or
pictures saved at once) can each pass the same check: the overshoot is about one run's worst case
for each overlapping invocation, a small part of a day's budget, inside the 10% margin. Outside the
ledgers: what people write, the ledgers' own upserts (one or two a minute, about a dozen in the
cleanup's minute, which flushes before each step; about 1,250 rows on 2026-12-10) and the local chat simulation. The Workers spend limit is the account's backstop. ADR 0016's
rate limits and the edge rule bound what one person or address can spend.

## Cost incidents

**Signals.** The usage based billing notification at $7 (Billing, Notifications) means overage has
started: act at once. Before it, Workers Logs show `write_budget_warning` and
`write_budget_reached`, and `pnpm usage` (or the Workers and D1 dashboards) shows the cycle's use
against the budgets above. Set `notification_email` on the spend limit's policy: dashboard limits send none by default.

**The spend limit.** The owner set a Workers spend limit of $0.01 of overage (Billing, Spend
limits; beta since 2026-11-13), with a notification email, and the same for Durable Objects,
which Dexera does not use (read 2026-12-11). It covers Workers requests and CPU only, not D1 or R2, and is
enforced minutes late, so spending can pass it slightly. At the limit Cloudflare rejects every
Worker invocation with error 1103 until the next billing cycle: `usedexera.com` answers with
Cloudflare's 1103 error page, `/api/health` fails (so does the deploy's last step), scheduled runs
stop, and only static assets still load. Nothing in Dexera's logs explains it, because no Worker
runs. To restore service, raise or remove the Workers limit in Billing, Spend limits (or with
Cloudflare's [spend management CLI](https://developers.cloudflare.com/billing/manage/spend-management/cli/)),
check `/api/health`, then find what spent the allowance before setting the limit again. Otherwise
the block lasts until the cycle resets.

**Stopping spending.** Commands run from `apps/api` with a token that can edit Workers scripts (the
deploy token's permissions).

- Pause a job without a deploy: a secret applies from the job's next run.

  ```sh
  printf 1 | pnpm exec wrangler secret put PAUSE_NEWS --name dexera-api   # one job
  printf 1 | pnpm exec wrangler secret put PAUSE_SCHEDULED_JOBS --name dexera-api  # every job
  pnpm exec wrangler secret delete PAUSE_NEWS --name dexera-api            # resume it
  ```

  The switches are `PAUSE_ALERTS`, `PAUSE_MARKET_SYNC`, `PAUSE_NEWS`, `PAUSE_POSITIONING`,
  `PAUSE_STATISTICS`, `PAUSE_FUNDING`, `PAUSE_MEETINGS`, `PAUSE_WALLET_HISTORY` and
  `PAUSE_CLEANUP` (`budget::Job::switch`). Pausing alerts stops every alert from firing until it
  resumes, and nobody is told: the panel still lists them as running. Expiries still show, since
  tabs read them from each alert's time. A `dexera-alerts` ledger used up for the day does the same
  until 00:00 UTC, with `scheduled_job_over_budget` each minute. Use secrets, not `vars` in
  `wrangler.jsonc`: a deploy keeps secrets but resets vars. Any value but empty, `0`, `false` or `off` pauses.

- Stop model calls without a deploy (ADR 0029): `PAUSE_AI_MODELS` stops every OpenRouter call
  from the next run, and the stages run deterministically, as with `AI_MODELS` unset. The news run
  itself goes on.

  ```sh
  printf 1 | pnpm exec wrangler secret put PAUSE_AI_MODELS --name dexera-api
  pnpm exec wrangler secret delete PAUSE_AI_MODELS --name dexera-api       # resume them
  ```

  Models are off unless `AI_MODELS=openrouter` and the optional secret `OPENROUTER_API_KEY` are
  both set. Deploys never sync or require the key: set it by hand
  (`pnpm exec wrangler secret put OPENROUTER_API_KEY --name dexera-api`) only when the owner turns
  models on. The `openrouter-calls` ledger counts the day's calls against `AI_DAILY_CALLS`.

- Stop every cron: remove the triggers in the dashboard (Workers, `dexera-api`, Settings, Trigger
  events). The next deploy restores them from `wrangler.jsonc`; pause the jobs instead to stop them
  across deploys.
- Undo a release: `pnpm exec wrangler rollback` in `apps/api` or `apps/web`.
- Read the ledgers:
  `pnpm exec wrangler d1 execute dexera --remote --command "SELECT * FROM write_budget ORDER BY day DESC LIMIT 12"`.
- A flood from outside: add a WAF custom rule or an IP access rule in the dashboard, or turn on
  Under Attack mode, so Cloudflare answers before a Worker runs.

**What is billed.** Requests Cloudflare stops before a Worker runs are not billed: its DDoS
protection, the edge's rules (`pnpm firewall`: the limit on `/api/auth/` and the scanner block),
other WAF and IP rules, challenges, and static assets, which Workers Assets serves without the
Worker. Every other request is billed and counts toward the spend limit, including the API's own
rate limit refusals and the scanners' 404s the edge rule does not match. Before the rule, 59% of
web requests were 404s (2026-12-09 to 2026-12-11), and the rule matches 79% of a week's 404s.
The web Worker's call to the API through the service binding is not billed as a second request, but both Workers' CPU counts. Every
expensive API route has a rate limit class (ADR 0016): streams, the assistant, wallet syncs
(per account and day), picture saves (per account, and the R2 ledger for everyone) and sign in.

**Worst cases**, past what is included:

| Resource        | Price past included                  | Bound                                                                                                                                                                          |
| --------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workers         | $0.30 a M requests, $0.02 a M CPU ms | The spend limit ($0.01, then an outage). Without it, a million API requests at the 750 ms ceiling would cost $15                                                               |
| D1 rows written | $1.00 a million                      | Jobs stop at 33.75 M a cycle. People's writes are bounded per account by ADR 0016; the 2026-11-28 runaway rate (about 7 M a day) would cost about $7 a day without the ledgers |
| D1 rows read    | $0.001 a million                     | A billion extra rows cost $1                                                                                                                                                   |
| D1 storage      | $0.75 a GB-month                     | 10 GB a database: at most about $11 a month for both, past the 5 GB included                                                                                                   |
| R2 Class A      | $4.50 a million                      | Saves stop at 900,000 a cycle                                                                                                                                                  |
| R2 Class B      | $0.36 a million                      | Each read is a Worker request, so the spend limit stops them first                                                                                                             |
| R2 storage      | $0.015 a GB-month                    | 64 KiB a picture: a million orphaned pictures would cost about $1 a month                                                                                                      |

## Interactive replay reads

A cold window reads at most 300 one-minute bars through the existing provider and one bounded funding page for a perpetual. The isolate caches 24 public windows for ten minutes. Each private frame reads one owner-scoped wallet ledger and at most one fills page (up to 2,000 fills) from the opening millisecond through the earlier of the recorded close and the replay window end. Private executions stay request-local. Local demo wallets generate their minute path from the same fixture marks used for the fills. Replay applies per-account quotas of 120 frames/minute and 900/hour, plus 8 cold windows/minute and 80/hour. Interactive playback keeps one frame request in flight and waits 2, 1 or 0.5 seconds after the response. At 1×, 2× and 4× a continuously playing tab can request up to 30, 60 and 120 automatic frames per minute respectively, before response latency. Manual and automatic steps share the same per-account minute and hour quotas. Returning to a trade finds its page in the existing portfolio read. The opening and exit requests can select the following trade in one pass over the same wallet ledger with constant extra space. Coverage is checked when the trader opens it. The preview adds zero wallet, fill or candle requests. It adds zero scheduled writes, streams or market backfills.

Each wider interval is requested once per replay on first use. The request counts as a replay frame, including its existing private read costs for an owned trade. A separate chart allowance caps these reads at 12 per minute and 120 per hour per account. Beyond the frame, the market adapter reads one page of up to 96 fully closed historical candles and, for a partially elapsed 4h or daily candle, up to 23 closed hourly rows in one more page. This adds at most 119 candle rows per request, or 14,280 per account-hour at the limit. The pinned minute window supplies the remaining fraction. Demo wallets fold their local minute fixture into one bucket at a time. Playback and switching back to a loaded interval require no further chart history reads. This adds no writer, stream or scheduled work.

## Local equivalents

`pnpm dev` runs the same Workers' code paths locally with a local D1 and R2 and email codes written to
the log, which the runner shows in its terminal. To send real email locally, put `DEXERA_ENVIRONMENT`, `EMAIL_DELIVERY=resend`,
`EMAIL_FROM` and `RESEND_API_KEY` in the ignored `apps/api/.dev.vars`. `pnpm check:bundles`
builds both Worker bundles with `wrangler deploy --dry-run`, which needs no credentials; CI
runs it too.
