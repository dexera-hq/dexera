# Rate limits by default

Owner: Dexera maintainers | Reviewed: 2026-11-30

## Objective

Stop spam and harm everywhere in Dexera without anyone using it normally ever meeting a limit, and
make limits the default for whatever is built next. The decision, what other apps do and the
mechanisms compared are in [ADR 0016](../../decisions/0016-rate-limits.md).

Out of scope: how streams poll and what they read (another change owns it), trading limits, and any
new Cloudflare service or binding.

## Acceptance

- A route without a class or a listed exemption fails the build or a test.
- A refusal says what happened and when it works again, and that time is true.
- Parallel requests do not pass an exact limit, against real D1.
- A scripted hour of heavy use meets no limit.
- No D1 row is written for a memory limit; `tests/write_budget.rs` is unchanged.
- What a person typed survives a refusal, and the page recovers by itself, on desktop and phone.

All met on 2026-11-30, none by a production figure: `api!` and
`every_documented_operation_has_a_limit_or_a_listed_exemption`; the wait tests in `limits/` and
`exact_waits_name_the_moment_an_attempt_is_admitted`; the parallel runs on real D1 under step 4 and
in `limits.spec.ts`; `heavy_normal_use_meets_no_limit`; the memory limiter, which holds no store, and
`write_budget.rs`, last changed in #177; `limits.spec.ts`, its screens on desktop and phone. #189,
#191, #193 and #194 are merged, their pull requests' full CI passed, and `main` deployed. The limits
themselves were not exercised in production, except the edge rule (below). Counting across isolates
and the Rate Limiting binding wait for the owner's decision on ADR 0016's proposals 1 and 2
([technical debt](../tech-debt.md)).

## Steps

1. The layer, the table, the defaults, streams per account and the client's handling of waits
   (`feat/rate-limits`). Done.
2. Limits per action, coalescing and what each screen shows (`feat/action-limits`, stacked). Done.
3. The edge rule (`feat/auth-firewall`, stacked). Done.
4. One of everything (`refactor/rate-limits`, stacked). Done: the table split by how a limit is
   counted, one `Window` and `Admission` for every exact limit, and in the web one deadline, one
   form submission, one jitter and one wording. It also fixed exact windows counting a row for one
   millisecond too long, which refused a retry made exactly when told, and put the wait between two
   codes and the network's code limit under their own names.

## Inventory on 2026-11-30, before this work

Every one of the 48 API operations and 34 web handlers was read. Only `email-codes`, sign-in
attempts, username changes, room lookups and joins, and posting were limited. Every other read,
stream and write was free to anyone signed in; `email-codes` with a taken `username` answered
without counting, so usernames could be probed at any speed; `readyz` let anyone query D1; any
made up session token cost a D1 read. A 429 was a final error to every stream and list, and
`Retry-After` was never read.

## Decisions

- `x-dexera-client` is set from `cf-connecting-ip` alone, for every API call, in
  `lib/server/api.ts`. Cloudflare overwrites one a visitor sends. `x-forwarded-for` and `x-real-ip`
  are never read. The API Worker has no public route, so nobody else can set the header.
- The layer keys by account without reading D1: the isolate remembers which account a session
  belongs to once a handler has authenticated it. The handler still checks the session itself.

## Costs

| Request                   | D1 before | D1 after                                       |
| ------------------------- | --------- | ---------------------------------------------- |
| Any request within limits | unchanged | +0 read, +0 written                            |
| Refused by a memory limit | full cost | 0                                              |
| A made up session token   | one query | one query, then 0 past the network's allowance |

Rows for step 2's statements, from the `meta` D1 reports locally, in a room of 1,010 messages, at
`feat/rate-limits` and after it:

| Request                                | Before (read, written) | After (read, written) |
| -------------------------------------- | ---------------------- | --------------------- |
| Post a message                         | 14, 5                  | 14, 5                 |
| Edit, no replies                       | 1,015, 2               | 14, 2                 |
| Edit a message with 100 replies        | 96,365, 202            | 416, 102              |
| Save an edit that changes nothing      | 96,365, 202            | 4, 0                  |
| React                                  | 4, 4                   | 4, 4                  |
| React as already reacted               | 3, 2                   | 4, 0                  |
| Refused by an action's memory limit    | full cost              | 0, 0                  |
| A refusal's true wait (an exact limit) | 0                      | at most 30 read       |

A refused memory limit on an action still costs the session check the handler makes first (one
indexed read). No migration.

## Validation

Step 1, on 2026-11-30: `pnpm check` and `pnpm build` passed and `pnpm smoke` passed 145 of 145.
Against the built Worker and local D1: 400 parallel reads of one account passed 240 and what refills
meanwhile; 80 parallel posts stored exactly 30; 20 open and close cycles of the alert stream left
another tab's stream live, directly and through Next; a 25th live stream ended the first with its
event. The first version ended streams in turn without regard to dead ones, and that probe is what
found it.

Step 2, on 2026-11-30. `pnpm check` and `pnpm build` passed. No local full browser run was green, on
a machine with a load of 17 to 30:

- `pnpm verify` first stopped at `market.test.ts`'s timeout test, as one `pnpm check` had; 140 runs
  of it since passed, loaded and idle, so the cause is unknown. The second reached smoke.
- Smoke with the default workers: 155 of 158, twice. Three alert tests failed both times while
  seeding the local chat simulation held D1 for 12 to 16 seconds. The base branch, same machine:
  144 of 145, one of those three failing, with a 7 second stall. They pass alone.
- Smoke with CI's three workers: 157 of 158. An assistant tooltip did not open on hover; it then
  passed 6 of 6, as on the base.

The thirty message limit was recorded with nothing simulated, on desktop and phone: the notice
before the API had to refuse, the draft kept, the countdown, the end after 56 seconds and the
message then sent, with no 429 and no horizontal scroll.

The edge rule was applied to `usedexera.com` on 2026-11-30 with `pnpm firewall apply`, and read back
as committed. From one address and data center, 63 of 90 requests in two seconds passed and all 87
after them got 429; the session route answered meanwhile, and the blocked route did 14 seconds later.

Step 4, on 2026-11-30: `pnpm check`, `pnpm build` and the whole browser suite (`--workers 3`) passed.
On the built Worker and local D1, in parallel: 1 of 6 codes to one address, 20 of 30 from one
network, 3 of 10 repeats, 30 messages in all, 10 room guesses by one account and 20 by four, and 5 of
8 username changes were admitted, and a code asked for at the moment a refusal named was sent. Rows
read and written by posts, edits and reactions are as before, and every refusal's read is an index
search. Asking a code too soon reads up to three rows or ranges in three queries, where it was one.
