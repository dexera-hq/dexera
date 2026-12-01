# Chat moderation, reporting, blocking and leaving

Owner: Dexera maintainers | Reviewed: 2026-12-01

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
- [ ] The room's screens: leaving, people, moderating, the log.
- [ ] Report a message, a person or a room; a queue for staff; what a room's moderators see.
- [ ] Blocking.
- [ ] The simulation exercises it; security.md, the debt table and chat-rooms.md are updated.

## Steps

Stacked pull requests: the core and its routes; the room's screens; reports and the Moderation page;
blocking, the simulation and closing docs. One migration, `0007_chat_moderation.sql`, holds every
table, so the stack renumbers at most one file if another change takes 0007 first.

## Decisions taken as defaults

Everything in ADR 0017 not quoted from the owner. In particular:

- Removed people are let back in by any moderator, banned ones by the owner or staff.
- An owner can be timed out by staff, never removed from their own room.
- Staff are protected from a private room's owner, who can still give away or delete the room.
- Suspended accounts read, leave, report and block, and do nothing else.
- The log keeps a year.

## Validation

- `apps/api/tests/moderation.rs`: the matrix, races through the routes, open streams, isolation,
  outages, floods, retention.
- `tests/harness/chat-moderation.test.mjs`: the Worker's own statements on D1, migrated from a filled
  database of today: stale decisions, concurrent ones, the last admin, costs, and the previous
  Worker's statements after it.
- `tests/harness/stream-reads.test.mjs`: unchanged and passing, so a quiet stream reads what it did.

## Remaining risks

- The limits on actions are counted per isolate, like every memory limit (ADR 0016).
- Nothing was run against production.
