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

## Steps

1. The layer, the table, the defaults, streams per account and the client's handling of waits
   (`feat/rate-limits`). Done.
2. Limits per action, coalescing and what each screen shows (`feat/action-limits`, stacked). Next.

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

## Validation

Step 1, on 2026-11-30: `pnpm check` and `pnpm build` passed and `pnpm smoke` passed 145 of 145.
Against the built Worker and local D1: 400 parallel reads of one account passed 240 and what refills
meanwhile; 80 parallel posts stored exactly 30; 20 open and close cycles of the alert stream left
another tab's stream live, directly and through Next; a 25th live stream ended the first with its
event. The first version ended streams in turn without regard to dead ones, and that probe is what
found it.
