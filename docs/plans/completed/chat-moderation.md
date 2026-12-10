# Chat moderation, reporting, blocking and leaving

Owner: Dexera maintainers | Reviewed: 2026-12-10

## Objective

From the owner's request on 2026-12-01: leaving rooms, reporting, blocking, moderation and roles for
chat. It is the last open criterion of [chat rooms](chat-rooms.md). The roles, the permission matrix,
the owner's answer about private rooms and the reasons are in
[ADR 0017](../../decisions/0017-chat-moderation.md).

Out of scope: automatic moderation, AI models, Durable Objects, new bindings, paid services, staff
access to private rooms, appeals, and notifying people of decisions by email.

## Acceptance criteria

- [x] Platform and room roles; the whole matrix decided in Rust, held by the statement that acts.
- [x] Leave a room; an owner gives it away or deletes it first (API).
- [x] Delete a message, time out, remove, ban, let back in, with a reason; access lost at once on
      open streams, mentions, notifications, listing and the password (API).
- [x] Suspend an account from chat; give and take platform roles; never without an admin (API).
- [x] An append-only log, for the room and for staff.
- [x] A first admin by an operator command only.
- [x] The room's screens: leaving, people, moderating, reporting, blocking, the log.
- [x] Report a message, a person or a room; a queue for staff; what a room's moderators see (API).
- [x] Blocking (API).
- [x] The Moderation page, and blocked people in settings.
- [x] The simulation exercises it; security.md, the debt table and chat-rooms.md are updated.

## Steps

Stacked pull requests: the core and its routes; reports and blocking in the API; the room's screens;
the Moderation page, blocked people, the simulation and closing docs. One migration, `0007_chat_moderation.sql`, holds every
table, so the stack renumbers at most one file if another change takes 0007 first.

## Decisions taken as defaults

Everything in ADR 0017 not quoted from the owner. In particular:

- Removed people are let back in by any moderator, banned ones by the owner or staff.
- An owner can be timed out by staff, never removed from their own room.
- Staff are protected from a private room's owner, who can still give away or delete the room.
- Suspended accounts read, leave, report and block, and do nothing else.
- The log keeps a year; a closed report 90 days, an open one a year.
- Reporting the same again joins the open report. The same person's report of something they reported
  in the last day changes nothing, so closing it is not undone by repeating. Ten new ones an hour.
- A report keeps the message as first reported. In a private room staff see that message alone, once
  they open the report, which is recorded once an hour for each person.
- Nobody handles a report about themselves; staff who own the room do not see who reported.
- A room's moderators see reports of messages by people below them, without who made them, and a badge
  on those messages, live. The marker that carries it reaches every stream but is sent to no one else.
- Blocking folds messages and quotes away, with a way to show one; it stops mentions and typing, and
  hides mentions already there until unblocked. It changes nothing about moderation, for or against.
  500 people at most.

## Validation

- `apps/api/tests/moderation.rs`: the matrix, races through the routes, open streams, isolation,
  outages, floods, retention.
- `apps/api/tests/reports.rs`: reports, the queue, private rooms, the badge, retention, blocks.
- `tests/harness/chat-moderation.test.mjs`: the Worker's own statements on D1, migrated from a filled
  database of today: stale decisions, concurrent ones, the last admin, costs, and the previous
  Worker's statements after it.
- `tests/e2e/chat-moderation.spec.ts`: each flow between real pages on the built Workers, desktop and phone.
- `tests/e2e/moderation-page.spec.ts`: the Moderation page (members get 404, reports, people, the log,
  a private room, an outage) and blocked people in settings, desktop and phone.
- `mock/chat/spam.rs`: the simulation reports, blocks and moderates its adverts over memory stores.
- `tests/harness/stream-reads.test.mjs`: unchanged and passing, so a quiet stream reads what it did.

## Remaining risks

- The limits on actions are counted per isolate, like every memory limit (ADR 0016).
- Nothing was run against production.

## Closed (2026-12-10)

Every criterion is met on `main`. Merged in #202 (roles, leaving, moderation and the log in the
API), #203 (reports, the staff queue and blocking in the API), #205 (the room's screens), #206 (the
Moderation page, blocked people and the simulated spam) and #213 (one typed place for each rule,
table and flow). The evidence is the validation above: `apps/api/tests/moderation.rs`,
`apps/api/tests/reports.rs`, `tests/harness/chat-moderation.test.mjs`,
`tests/e2e/chat-moderation.spec.ts`, `tests/e2e/moderation-page.spec.ts` and
`apps/api/src/mock/chat/spam.rs`, with `apps/api/migrations/0007_chat_moderation.sql` applied.
CI runs every one of them on each merge to `main`, and CI run 48481011473 on `f30ce44` passed. The
risks above stay open: per isolate limits wait for ADR 0016's proposal 2 ([open decisions](../../decisions/open.md)).
