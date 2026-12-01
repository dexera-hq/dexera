# Stream and ingester reads on D1's free plan

Owner: Dexera maintainers | Reviewed: 2026-12-01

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
since #190. Unverified, so the plan stays active: a full idle day, a tab open all day, and many tabs.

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
  counted as a stream because no route is recorded). Scheduled runs: P50 11 ms, P99 78 ms on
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
stream (a smaller `sse::Budget`) or Workers Paid. Not built here.

## Remaining risks

- CPU: 10 ms per invocation is not measurable locally. Process time per read fell from 5.8 ms to
  about 4 ms (local D1 and TLS included), and an invocation does about 38 reads instead of up to 600. Check `exceededCpu` on `dexera-api`; a cut resumes at once.
- Requests: streams reopen more often than every ten minutes, about 3,700 web requests a day for
  one tab (100,000 allowed). The watchlist panel adds at most 864 since
  [its prices are streamed](watchlist-stream.md).
- Figures are local counts on the production schema, not a production bill.
