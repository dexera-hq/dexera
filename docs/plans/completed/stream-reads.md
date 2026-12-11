# Stream and ingester reads on D1's free plan

Owner: Dexera maintainers | Reviewed: 2026-12-10

Since 2026-12-09 the account is on Workers Paid ([ADR 0022](../../decisions/0022-workers-paid.md)).
This plan's limits and readings are the free plan's; what they count now reads against
[the budgets](../../engineering/deployment.md#plan-and-budgets), and its CPU cuts no longer happen
below the Worker's 750 ms ceiling. The streams keep their own bounds (`sse::QUERIES`,
`sse::FETCHES`).

## Objective

D1's free plan allows 5 million rows read a day for the whole account; past it every query
fails, sign-in included. Upgrading is not an option yet. Cut what open tabs and the idle
ingester read, without delaying or losing an alert, a notification or a message.

## Acceptance criteria

- One dashboard tab open all day, 20 alerts and a chat room: under 5% (250,000 rows), idle excluded.
- Idle well below 28%. Five people, 8 hours, 5 alerts and a room each: under 25%, idle included.
- Daily writes not materially higher; `tests/write_budget.rs` unchanged.
- No invocation exceeds 50 D1 queries or 50 external requests; any cut resumes by itself.
- Alerts evaluated every second, in hidden tabs, across tabs and devices. Sessions end streams
  as promptly as before (15 seconds between checks).

Status on 2026-11-30, with the pull requests up to #194 in. Locally every criterion holds: the row
budgets in `tests/harness/stream-reads.test.mjs`, the paces in `apps/api/tests/alerts.rs` and
`chat.rs`, the daily writes in `write_budget.rs` (unchanged), and the measurements below. The
[production reading](#production-reading-2026-12-01) confirms the idle rate and that nothing was cut
since #190. The [second reading](#production-reading-2026-12-09) measured five full idle days at 1.7
to 1.8% of the read limit. Unverified, so the plan stays active: a tab open all day, and many tabs.

## What was measured

The release Worker under `wrangler dev` (workerd, local D1), real Hyperliquid data (197 markets,
591 sync records), `meta.rows_read` and `rows_written` of every statement recorded by a wrapper
around the D1 binding. 20 alerts, 60 old notifications. A read takes about 1.6 s there because
Hyperliquid is far from the machine; per-day figures below use one read a second.

| Read                                    | Before | After | Why                                                |
| --------------------------------------- | ------ | ----- | -------------------------------------------------- |
| Alert stream, quiet, per read           | 100    | 1     | 40 alerts, 60 old notifications, against a version |
| 20 alerts                               | 40     | 20    | SQLite counts each sorted row again                |
| New notifications, none new             | 60     | 0-1   | `?2 IS NULL OR id > ?2` read the whole history     |
| Chat stream, quiet, per second          | 2      | 0.75  | Every 2 s, who is typing every 4 s                 |
| Who is typing, 4 marks left behind      | 5      | 1     | Marks stay until the daily cleanup; now an index   |
| Session check                           | 2      | 1     | The account is not needed                          |
| Catalog refresh, per isolate and minute | 394    | 1     | Every 60 s, sorted; now a version first            |
| Ingester run                            | 985    | 4     | 197 more on catalog runs (one in five)             |

The catalog refresh was not in the estimate that led here: an open tab made it read 567,000
rows a day by itself.

| Per day                                   | Before         | After (bound)  |
| ----------------------------------------- | -------------- | -------------- |
| Idle                                      | 1.42M (28%)    | about 2%       |
| One tab, 20 alerts and a room             | about 9.5M     | 236,000 (4.7%) |
| Five people, 8 hours, 5 alerts and a room | over the limit | about 9%       |

"Before" includes the 60 old notifications and the catalog refresh; without any history the
same tab reads about 4.2M. Streams observed locally read at 180,000 a day. Each further
tab costs the same again: 4 all-day tabs use a fifth of the limit, about 20 use all of it.

## Decisions

- **Version row.** `accounts.alert_version` moves with every alert change and notification, in
  the same transaction. The stream keeps its alerts, evaluates them every second in memory, and
  reads the rest when the version moved, so other devices and isolates are seen within a second
  as before. Writes to alerts move it explicitly, since a trigger inflates D1's change count,
  which those writes' results depend on and which a rolled back Worker would misread.
  Notifications have three writers and no reader of that count, so a trigger moves it. Cost: one
  row written per alert change and per notification. A stream that loses a conditional write
  reads again. A full page of notifications is followed by another read whatever the version.
- **Streams end themselves.** Cloudflare documents 50 D1 queries per invocation (a batch is
  one) and 50 external subrequests on the free plan. Streams are one invocation, so `sse::Budget`
  ends them after about 38 seconds (alerts) or a minute (chat). Local workerd enforces neither limit (1,200 of each passed);
  enforced by the wrapper, the old alert stream ended in an error and the new one never reached
  it. Whether the two limits are one is not documented. If they are, a query fails after about 24
  seconds and the client resumes from its cursor.
- **Prices first.** Fewer D1 queries alone would have let a stream outlive its 50 price
  requests and silently stop triggering. Reads are capped (`alerts::MAX_READS`), `tickers` no longer
  reads candles per market, and a stream that read no price ten times in a row ends.
- **Reopening takes no timer.** A hidden tab's timers run as rarely as once a minute, so a
  stream that lasted five seconds and then ended or was cut is reopened at once, with no
  "reconnecting" shown.
- **Quiet rooms.** A message after a silence shows within 2 seconds and typing within 4; a
  conversation is read every second. Nothing is evaluated there, and mentions come with alerts.
- **Ingester.** `market_state` says whether every pair has a sync record; then a partial index
  finds the due copies. A copy writes one more row (the index), about 2,400 a day, counted inside
  the row budget. The daily cleanup has the next run check every pair again.

- **One home for each fact.** `plan.rs` holds the plan's limits, `sql.rs` the repeated statements
  and column lists, `auth::stream::StreamSession` the session and budget of every stream, and
  `lib/live-stream.ts` the browser's loop, which alerts, rooms, the market and the portfolio each
  had a copy of. Versions are types (`AlertVersion`, `CatalogVersion`).

Not chosen:

- **A covering index on alerts**: saves nothing after the sort is gone, and adds a row to every
  alert write.
- **One shared stream per browser**: saves 1.6 to 3% per extra tab, but a frozen leader tab would
  hold the lock and silence the others' alerts. The targets do not need it.
- **Hidden tabs closing their chat stream**: would save about 1.7% per hidden tab. Not needed.
- **Durable Objects**: an object that evaluates alerts each second, or holds a response stream,
  never hibernates: 86,400 s x 0.125 GB = 10,800 GB-s, 83% of the free 13,000 a day for one
  person. An alarm each second writes 86,400 rows. Hibernating WebSockets would make chat nearly
  free, but replace the transport through Next. No ADR is proposed.

## Validation

- `tests/harness/stream-reads.test.mjs`: runs the Worker's own SQL, exported with its pace as
  `contracts/reads.json`, on local D1
  and fails when a quiet read, an opening stream, an idle ingester run or the day of one tab
  costs more than its budget. `apps/api/tests/alerts.rs` and `chat.rs` hold how often each runs.
- `apps/api/tests/alerts.rs`: another device, several tabs, owner isolation, 100 triggers at
  once, sign-out, D1 failure and resume, price outage.
- Real Worker, both builds: create, edit, trigger, restart, delete and a mention reached every
  tab in 1.3 to 2.7 s before and after (the 1.6 s read above); 3 notifications stored, 3 received.

- Browser (`tests/e2e/alerts.spec.ts`, "reopen without a timer"): two tabs with slowed timers; each
  stream ends and reopens, an alert made elsewhere reaches both once, one notification is stored.
  It fails when the client waits on a timer. The rows test fails when a sort is put back.
- Two catalog runs five minutes apart on live data changed no market, so the catalog's version
  rarely moves.
- `pnpm verify`, on a machine loaded by other work (load average 21 to 41), did not pass in one
  run. First: one client timer test (10 ms against 30 ms), then 8 of 8. Second: an unused variable,
  fixed. Third: 136 browser tests passed and 9 desktop ones in alerts and auth timed out; those
  suites and chat then passed 26 of 26 with two workers. Last: everything up to the browser passed,
  then 145 passed and one failed on an avatar request cancelled at the end of its test; that
  suite then passed 39 of 39 (three times over). Both Worker bundles build.
- After the cleanup that gave each fact one home: `pnpm check` and `pnpm build` passed. `pnpm
verify` passed up to the browser, where 129 tests passed and 17 failed, mostly on timeouts (load average above
  40, other work running); those suites then passed 99 of 99 with two workers. Measured again on
  the real Worker: 233,280 rows a day for 20 alerts and 86,400 for a room in separate runs of two
  minutes (local prices slow the polls, so alerts stay under the bound in the harness), and an idle
  ingester run reads 4 rows. `apps/web/tests/live-stream.test.ts` fails when any rule of the
  browser's loop is taken out.

## Production reading (2026-12-01)

Read at about 03:45 UTC from Cloudflare's GraphQL Analytics API, by UTC day, with a token limited to
Account Analytics: Read. Rows are `dexera` and `dexera-market` together, from D1's daily dataset (reported sample
interval 1). Requests are both Workers, API invocations and scheduled runs included, from the
Workers overview dataset.

| Day        | Rows read (of 5M) | Rows written (of 100k) | Requests (of 100k) | Notes                        |
| ---------- | ----------------- | ---------------------- | ------------------ | ---------------------------- |
| 2026-11-28 | 695,697 (14%)     | 245,458 (245%)         | 1,160 (1.2%)       | Write limit incident         |
| 2026-11-29 | 1,858,547 (37%)   | 9,654 (9.7%)           | 2,208 (2.2%)       | Last full day before #190    |
| 2026-11-30 | 666,230 (13%)     | 13,700 (14%)           | 2,822 (2.8%)       | #190 at 09:07, #198 at 11:24 |
| 2026-12-01 | 15,552 (0.3%)     | 3,196 (3.2%)           | 247 (0.2%)         | Partial, until about 03:45   |

- **Idle reads: the estimate held so far.** Before #190, an hour without app use mostly read 60,900 to 63,100 rows. From 13:00 on 2026-11-30 to 03:00, 14 full hours with no `dexera` query, 51,166 rows were
  read and 8,959 written, 3,655 and 640 an hour; that pace over a day would be about 1.8% of the read
  limit, which is arithmetic, not a measured day.
- **Costliest queries.** On 2026-11-29: the whole catalog (968,418 rows read) and all sync records
  (857,625). On 2026-11-30 from 12:00: the catalog read 156 times (31,653), due pairs (5,457),
  candle inserts (4,415). Query counts are sampled by about 1.5 to 3.
- **Service binding.** The datasets count the API's invocations called through the binding as requests of
  their own, so the two Workers' figures overlap. Whether the 100,000 limit counts them is not shown.
- **Cut invocations.** `exceededResources` on `dexera-api`: 58 on 2026-11-29 (of 231 fetches, 25%; 27
  after a 200 response had begun, P50 exactly 10,000 µs; 55 lasted under 5 seconds). The last was between 10:00 and 11:00 that day, 22 hours
  or more before #190, so the data does not show that #190 ended them. No `dexera-web`
  invocation and, since #190 was deployed, no API fetch (about 225) or web request (about 667); all
  1,659 scheduled runs recorded since 2026-11-30 succeeded. Other errors (`scriptThrewException`): 37 API and
  27 web invocations on 2026-11-29, none since; the data does not say why.
- **CPU, against 10 ms** (microseconds in the data, grouped by invocation time, 5 seconds or more
  counted as a stream because no route is recorded). Corrected on 2026-12-09: a row of that grouping
  can hold several invocations that started in the same second, and its CPU is their sum, so the
  page figures below read high. Per invocation, web requests after #198 used a P50 of 21 ms
  (Cloudflare's own quantile), not 274 ms, and the four streams after #198 117 ms, not 339 ms. Scheduled
  runs and the other streams were mostly alone in their second; see the
  [second reading](#production-reading-2026-12-09). Scheduled runs: P50 11 ms, P99 78 ms on
  2026-11-30, and 9.5 and 70 ms on 2026-12-01 so far. Streams that ended normally: P50 1.4 s on
  2026-11-29 (6), 347 ms from 09:08 to 11:25 on 2026-11-30 (16), 339 ms after #198 (4, 60 seconds long).
  Other API fetches: P50 5 ms, P99 48 ms on 2026-11-29; 9 ms between the deployments; 18 ms after (35 of
  them). Web requests: P50 26 ms on 2026-11-29, 274 ms after #198 (423). Streams the client closed used less (P50 46 ms, then 93 ms). None of these was cut,
  so Cloudflare does not cut each one over 10 ms. How long it tolerates that is unknown.

**Limits.** Workers analytics are sampled and Dexera has a handful of users, with no day-long tab and
almost no watchlist use, so nothing here tests the one-tab or five-person budgets, many tabs, or the
50 query limit. Low traffic makes "no cut" a weak statement.

**At risk.** Streams that run their course use over 30 times the free plan's CPU per invocation and stay safe only while
Cloudflare tolerates it; 2026-11-29 shows it can cut them. If cuts return, the fix is fewer reads per
stream (a smaller `sse::Budget`) or Workers Paid. Not built here. They returned on 2026-12-01 and
2026-12-09 ([second reading](#production-reading-2026-12-09)).

## Production reading (2026-12-09)

Read at about 05:40 UTC with a read-only token: GraphQL Analytics for D1 and Workers, and Workers
Logs for routes and job lines (aggregate figures only). Full UTC days from 2026-12-01, and 2026-12-09
until the reading. Deployments in the window: chat moderation and wallets (#202 to #201, 09:26 to 11:41 on
2026-12-01), perpetual metrics (#217, 08:36 on 2026-12-07), news (#220, 05:27 on 2026-12-08), market
context (#222, 14:41) and the Rare UI changes (#227 to #229, 16:25 to 16:35).

| Day        | Rows read (of 5M) | Rows written (of 100k) | Requests (of 100k) | API cut | Notes                      |
| ---------- | ----------------- | ---------------------- | ------------------ | ------- | -------------------------- |
| 2026-12-01 | 99,700 (2.0%)     | 14,417 (14.4%)         | 2,669 (2.7%)       | 114     | Chat and wallets deployed  |
| 2026-12-02 | 86,066 (1.7%)     | 14,446 (14.4%)         | 1,816 (1.8%)       | 0       | No API request: idle       |
| 2026-12-03 | 88,694 (1.8%)     | 14,686 (14.7%)         | 1,803 (1.8%)       | 0       | Idle                       |
| 2026-12-04 | 89,936 (1.8%)     | 14,932 (14.9%)         | 2,209 (2.2%)       | 0       | Idle                       |
| 2026-12-05 | 87,024 (1.7%)     | 14,883 (14.9%)         | 1,518 (1.5%)       | 0       | Idle                       |
| 2026-12-06 | 89,196 (1.8%)     | 14,990 (15.0%)         | 1,507 (1.5%)       | 0       | Idle                       |
| 2026-12-07 | 90,837 (1.8%)     | 14,776 (14.8%)         | 7,215 (7.2%)       | 0       | #217; web scanned          |
| 2026-12-08 | 102,704 (2.1%)    | 17,033 (17.0%)         | 3,995 (4.0%)       | 1       | #220, #222, Rare UI        |
| 2026-12-09 | 38,144 (0.8%)     | 4,706 (4.7%)           | 781 (0.8%)         | 33      | Partial, until about 05:40 |

Rows are both databases from D1's daily dataset (sample interval 1); `dexera` read under 4,000 rows
on any day. Requests are both Workers' fetches (sampled, about 1 to 1.4) and every scheduled run
(exact, from the scheduled invocations dataset). "API cut" is `exceededResources` on `dexera-api`.

- **Idle is measured now.** Five full days without an API request read 1.7 to 1.8% and wrote
  14.4 to 15.0%, as estimated. The market ingester's catalog run (one minute in five) reads the whole catalog (about 213
  rows, 290 times a day, about 63,000 rows): 70% of a day's reads.
- **Requests.** Under 8% on every day. 2026-12-07's 5,670 web requests were mostly scanners: in
  the sampled logs, 76% of web requests are 404s for paths like `/.env` and `/wp-login.php`.
- **Writes after Intelligence.** In the 15 hours after #222 the market ingester wrote about 8,500
  rows (as before), positioning's first fill 1,731 report rows, news 502 (articles, topics, impacts),
  statistics 70, and every context run one source row. A day with Intelligence adds about 1,500
  rows (1.5%), more while positioning fills.

**CPU per Worker and event, in ms** (Cloudflare's quantiles, per invocation):

| Day        | API fetch P50/P90/P99 | Web fetch P50/P90/P99 | Scheduled P50/P90/P99 |
| ---------- | --------------------- | --------------------- | --------------------- |
| 2026-12-01 | 10 / 50 / 178         | 11 / 109 / 286        | 9.1 / 42 / 75         |
| 2026-12-02 | none                  | 16 / 183 / 344        | 9.1 / 42 / 70         |
| 2026-12-03 | none                  | 6 / 176 / 396         | 9.5 / 40 / 72         |
| 2026-12-04 | none                  | 9 / 128 / 320         | 9.0 / 39 / 69         |
| 2026-12-05 | none                  | 125 / 254 / 538       | 8.4 / 39 / 65         |
| 2026-12-06 | none                  | 156 / 283 / 388       | 9.0 / 37 / 64         |
| 2026-12-07 | 5 / 187 / 309         | 10 / 31 / 283         | 9.7 / 48 / 86         |
| 2026-12-08 | 8 / 161 / 328         | 9 / 111 / 286         | 10.5 / 43 / 70        |
| 2026-12-09 | 148 / 210 / 319       | 13 / 128 / 231        | 11.6 / 37 / 57        |

Startup CPU is counted apart: a cold API isolate costs about 17 to 22 ms (P90), a cold web isolate
170 to 330 ms.

**Scheduled runs by job** (every run, unsampled; the job is the cron and the scheduled minute):

| Job                             | Runs a day | P50  | P90  | P99/max  | Over 10 ms | Since          |
| ------------------------------- | ---------- | ---- | ---- | -------- | ---------- | -------------- |
| Market ingester, catalog minute | 288        | 40.5 | 64.3 | 93 / 177 | 99%        | before 12-01   |
| Market ingester, other minutes  | 1,008      | 7.3  | 20.6 | 34 / 68  | 33%        | before 12-01   |
| Statistics (13, 23, 43, 53)     | 96         | 43.7 | 62.1 | 71 / 71  | 100%       | #222 (59 runs) |
| News (`*/5`)                    | 288        | 13.8 | 23.9 | 46 / 93  | 72%        | #220 (289)     |
| Positioning (3, 33)             | 48         | 8.4  | 21.0 | 25 / 25  | 33%        | #222 (30)      |
| Cleanup (03:17)                 | 1          | 16.7 | 26.0 | 26 / 26  | 8 of 9     | before 12-01   |

- **No scheduled run was cut or failed** (12,146 since 2026-12-01). Jobs record failures and carry
  on. Workers Logs keep about one invocation in ten; scaled up they show about 320 Hyperliquid 429s,
  180 failed candle syncs and 120 failed catalog syncs since 2026-12-02, and one unreachable CFTC read
  (16:03 on 2026-12-08). No news or statistics failure was logged.
- **News.** A run that got a 304 used 2 to 3 ms in some sampled runs and 10 to 32 ms in most, so
  the cost of an unchanged run is the invocation, not the feed. Runs that stored stories used 28 to
  31 ms. Logged `news_ingested` lines: 34 unchanged, 3 fresh.
- **Statistics** use four times the limit in every run, against about 2 ms natively: two candle
  requests and their JSON, about 40 times slower in the Worker.
- **Positioning** rests at about 7 to 9 ms; its fill runs used 7 to 10 ms in the sampled lines.
- **Before and after.** Total scheduled CPU was 20.3 to 22.5 s a day before 2026-12-07, 25.2 s on
  2026-12-07 (#217: the market ingester's P90 went from about 42 to 48 ms and its maximum to 177 ms),
  and back to 23.5 s on 2026-12-08. A full day with news and the context jobs comes to about 28 s.
  The Rare UI deployments changed no scheduled figure; the web Worker's P50 stayed 9 to 13 ms.

**Cuts.** Workers Logs name the route and the resource: the sampled cuts are `exceededCpu` on
`GET /v1/alerts/stream`. API cuts came in two episodes, 13:42 to 14:14 on 2026-12-01 (114, about two
hours after the wallets deployment) and 01:00 to 01:48 on 2026-12-09 (33), plus one at 15:00 on
2026-12-08 whose route was not sampled. Both episodes came while one tab kept the alert stream open
back to back: full streams of 44 to 56 seconds, 39 to 40 subrequests and 110 to 270 ms of CPU each.
Cloudflare cut a stream mid-run, then cut every reopened stream at exactly 10 ms for 30 to 90
seconds, then allowed full streams again, several times over. After one cut
on 2026-12-09 six requests threw at once (under 1 ms each), and the web Worker's proxy threw with
the API (52 and 27 `scriptThrewException`). Each cut resumed, as designed, but alerts were not
evaluated during an episode. A full alert stream uses 2.7 ms of CPU per second it is open.

**Grouped rows.** The [first reading](#production-reading-2026-12-01) grouped invocations by the
second they started in. Many web requests share a second (488 of 1,106 rows on 2026-12-07), so the
row's summed CPU put the web P50 at 35 to 171 ms where Cloudflare's per invocation P50 was 5 to 16 ms.
Alert streams start alone and were barely affected (148 against 156 ms on 2026-12-08). The figures
above use Cloudflare's quantiles or single invocations.

**Where the CPU goes** (sampled logs since 2026-12-02): API fetch CPU is mostly `GET /v1/alerts/stream`
(P50 157 ms). Web CPU is a third the landing page `/` (P50 65 ms, P90 242 ms, rendered on each
request), half 404s for scanners (P50 9 ms, many 200 to 380 ms on a cold isolate), and the rest the
app. A cold email code request used 15 ms (one sample, not cut).

**Limits.** Traffic is still a handful of people. Workers Logs are sampled, so the per-route and
per-job failure counts are estimates; scheduled CPU and D1 rows are not.

## Production reading (2026-12-11)

Read at about 13:30 UTC with a read-only token, after the Workers Paid changes: CPU caps and ledgers
(#239, 16:18 on 2026-12-09), the alert job (#241, 16:25), passwords (#244, 05:03 on 2026-12-10),
ledger metering (#243, 05:34), relaxed Intelligence caps (#240, 05:40) and the sign in redesign
(#248, 12:24 on 2026-12-11). GraphQL Analytics for Workers, D1 and R2, and Workers Logs (about one
invocation in ten) for job lines and routes. Aggregate figures only.

**Against [the budgets](../../engineering/deployment.md#plan-and-budgets)**: the cycle so far (from
2026-11-12), and 2026-12-10, the first full day on Workers Paid:

| Resource         | Cycle so far | Of the cycle's budget | 2026-12-10 | Of the day's budget |
| ---------------- | ------------ | --------------------- | ---------- | ------------------- |
| Workers requests | 51,290       | 0.6%                  | 5,170      | 1.9%                |
| Workers CPU      | 1,474,737 ms | 5.8%                  | 179,323 ms | 21.8%               |
| D1 rows read     | 4.71 M       | 0.02%                 | 576,760    | 0.08%               |
| D1 rows written  | 283,780      | 0.6%                  | 16,060     | 1.1%                |
| R2 Class A       | 5            | 0.0%                  |            |                     |
| R2 Class B       | 197          | 0.0%                  |            |                     |

`dexera-market` read 4.65 M rows and wrote 281,040 in the cycle, `dexera` 60,750 and 2,740. On
2026-12-10 `dexera-market` wrote 14,850 rows, 1.6% of its ledger's day. KV had no operation. No
`write_budget_*`, `scheduled_job_*` or `cleanup_over_budget` line was logged.

**Scheduled runs** in ms (every run, unsampled; from #240's deployment unless stated):

| Job                                 | Runs  | P50  | P90  | P99   | Max   |
| ----------------------------------- | ----- | ---- | ---- | ----- | ----- |
| Alerts, one alert armed (from #241) | 1,808 | 44.4 | 71.8 | 129.5 | 182.0 |
| Alerts, none armed                  | 879   | 2.6  | 10.4 | 21.0  | 31.5  |
| Market ingester, catalog minute     | 381   | 41.6 | 91.6 | 148.9 | 163.3 |
| Market ingester, other minutes      | 1,081 | 11.0 | 31.0 | 65.6  | 138.8 |
| Statistics                          | 127   | 45.0 | 84.8 | 138.1 | 141.6 |
| Funding                             | 190   | 28.3 | 52.9 | 99.8  | 102.7 |
| News (`*/5`)                        | 380   | 18.0 | 32.2 | 54.8  | 70.2  |
| Wallet history (`*/10`)             | 190   | 9.8  | 16.5 | 22.2  | 35.0  |
| Positioning                         | 63    | 3.2  | 15.9 | 28.1  | 32.7  |
| Meetings                            | 63    | 2.8  | 15.6 | 38.8  | 53.3  |

- **No run was cut or failed.** The costliest used 183 ms, a quarter of the API's 750 ms cap. Since
  #239 no fetch was cut either, and neither Worker threw.
- **The alert job costs what it cost locally.** One armed alert used 44 ms at P50, where
  [ADR 0023](../../decisions/0023-alerts-every-minute.md) expected about 10 ms in production (a
  quarter of the local 42 ms). At that rate one alert spends about 1.9 M ms a 30 day cycle, 6% of the
  CPU included. While it was armed each run also read the whole catalog (213 rows, about 300,000 rows
  a day, 0.04% of the day's reads); the reads stopped with it.
- **#240's relaxed caps** raised statistics' maximum from 71 to 142 ms and news' P99 from 46 to
  55 ms. Funding, not read before, uses 28 ms at P50.
- **Cleanup** ran both nights at 03:17:01 (13.1 and 40.2 ms) and logged all seven steps. On 2026-12-10 it deleted
  nothing; on 2026-12-11 its ledger, `dexera-cleanup`, recorded 7 rows.
- **Hyperliquid 429s** (`hyperliquid_rejected`) continue as before, 15 to 78 sampled lines a day,
  with the failed candle and catalog syncs they cause, the most on 2026-12-10 after funding started.
- **Passwords:** the owner used them after the reading (13:45 UTC). `POST /v1/auth/password-session`
  used 94 ms of CPU (601 ms wall) and `PUT /v1/account/password` 80 ms, after an email code. The web
  Worker's proxy added 10 to 14 ms. One request each, an eighth of the 750 ms cap.
- **Web:** 59% of web requests since #239 were 404s.
- **Ledger upserts:** about 1,250 on 2026-12-10, one or two a minute, but 13 in the cleanup's
  minute on 2026-12-11, more than the four a minute [the guards](../../engineering/deployment.md#plan-and-budgets)
  assumed (now corrected). The cleanup flushes its meters before each step, so a cleanup that deletes a little in
  several steps adds one upsert for each.

**Plan, spend limits and ledgers** (Billing and D1 read access, the same day):

- Workers Paid ($5 a month) is active, and the billing period runs from the 12th to the 12th.
- Two spend policies are enabled, each a $0.01 `usage_block` with a notification email: Workers,
  and Durable Objects. A third policy, an email alert at $7 of total spend, is on.
- `write_budget` rows: on 2026-12-09, `dexera-market` 5,029 and `dexera` 368. On 2026-12-10,
  `dexera-market` 16,525 (1.8% of its day), `dexera` 272 and `dexera-alerts` 10. On 2026-12-11 so
  far, `dexera-market` 9,472 and `dexera-cleanup` 7. The ledger counts exactly. D1's analytics,
  sampled, estimated 14,850 for `dexera-market` on 2026-12-10.
- Storage: `dexera-market` 27 MB, `dexera` under 1 MB, 0.6% of the 4.5 GB budget.

## Remaining risks

- CPU: 10 ms per invocation is not measurable locally. Process time per read fell from 5.8 ms to
  about 4 ms (local D1 and TLS included), and an invocation does about 38 reads instead of up to 600. Check `exceededCpu` on `dexera-api`; a cut resumes at once.
- Requests: streams reopen more often than every ten minutes, about 3,700 web requests a day for
  one tab (100,000 allowed). The watchlist panel adds at most 864 since
  [its prices are streamed](watchlist-stream.md).
- Figures are local counts on the production schema, not a production bill.

## Closed (2026-12-10)

Closed, finished where it still applies and overtaken where it does not. The read cuts merged in
#190, #194, #195 and #198 and hold in production: idle days read 1.7 to 1.8% of the free plan's
limit ([second reading](#production-reading-2026-12-09)). The unverified criteria, one tab open all
day and many tabs, were targets against the free plan's 5 million rows a day and the per-tab alert
stream. The account moved to Workers Paid ([ADR 0022](../../decisions/0022-workers-paid.md)), whose
allowances are tracked in [the budgets](../../engineering/deployment.md#plan-and-budgets), and alerts
are now evaluated by a per-minute job with no stream
([ADR 0023](../../decisions/0023-alerts-every-minute.md), #241), so the alert stream's cost and cuts
are gone. `tests/harness/stream-reads.test.mjs` still prices the remaining streams on every CI run,
and CI run 48481011473 on `f30ce44` passed.
