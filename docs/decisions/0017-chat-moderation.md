# ADR 0017: Roles and moderation in chat

Owner: Dexera maintainers | Reviewed: 2026-12-01

Status: accepted on 2026-12-01 for what is built, by the owner's request: "For the chat leaving,
reporting, moderation, blocking, etc let's work on it too. We should maybe have new roles now, e.g
any moderator/admin of the platform can moderate a room, but the room owner can also moderate it,
any users can report a message, etc." Asked about private rooms, the owner answered that staff
"shouldn't have access to private rooms, indeed they should have a Moderation tab instead in the
sidebar", and that a reported message in a public room should be marked for them.

## Roles

- **Platform**: member, moderator, admin (`accounts.staff_role`). Staff moderate public rooms.
- **Room**: owner, moderator (appointed by the owner), member.

Rank: member < room moderator < room owner < platform moderator < admin. **Nobody acts on someone
who stands as high or higher, or on themselves.** A platform role counts as power in public rooms
only, and protects everywhere: an owner cannot act on staff, even in a private room they were
invited to. Someone timed out, suspended or shut out has no power.

## Permission matrix

An action is its effect (`moderation::store::Effect`): what the log says of it, until when it holds,
the message it deletes and the role it gives all follow from it. Requests are unions tagged by their
action or kind, so one that makes no sense cannot be written.

`moderation::standing` is the matrix in code; `apps/api/tests/moderation.rs` writes it out again
and checks every role, action and target. "Below" means anyone of lower rank.

| Action in a room                       | Member | Moderator             | Owner | Platform moderator  | Admin               |
| -------------------------------------- | ------ | --------------------- | ----- | ------------------- | ------------------- |
| Read, post, react; delete own message  | yes    | yes                   | yes   | public rooms, or in | public rooms, or in |
| Report; block                          | yes    | yes                   | yes   | yes                 | yes                 |
| Delete a message                       | no     | below                 | below | public: below       | public: below       |
| Time out (1 minute to 28 days), end it | no     | below                 | below | public: below       | public: below       |
| Remove                                 | no     | below                 | below | public: below\*     | public: below\*     |
| Let someone removed back in            | no     | below                 | below | public: below       | public: below       |
| Ban                                    | no     | below                 | below | public: below\*     | public: below\*     |
| Lift a ban                             | no     | no                    | below | public: below       | public: below       |
| Appoint a moderator                    | no     | no                    | below | no                  | no                  |
| Dismiss a moderator                    | no     | no                    | yes   | public: yes         | public: yes         |
| Give the room away                     | no     | no                    | yes   | no                  | no                  |
| Delete the room                        | no     | no                    | yes   | public, owner below | public, owner below |
| See its log, and reports in it         | no     | yes, not about higher | yes   | public: its log     | public: its log     |
| Leave                                  | yes    | yes, losing the role  | no    | yes                 | yes                 |

\* Never the owner: a room is never ownerless. Staff can time an owner out, suspend them or delete
the public room.

| Platform action                               | Member | Moderator      | Admin                   |
| --------------------------------------------- | ------ | -------------- | ----------------------- |
| Moderation page, reports, find a person       | no     | yes            | yes                     |
| Suspend from chat, end it                     | no     | members        | members, moderators     |
| Delete a message reported from a private room | no     | below          | below                   |
| Close and reopen a report                     | no     | not about self | not about self          |
| Give or take roles                            | no     | no             | below; own, if not last |
| See roles given and reports opened in the log | no     | no             | yes                     |

Lifting or changing a timeout, removal, ban or suspension also takes at least the rank of whoever
decided it: an owner does not undo what staff decided in their room.

## Decision

- **Decided in Rust, held by the statement.** An action reads what is known about both people as one
  JSON text each, Rust decides on it, and one D1 transaction does it. Its first statement stores the
  audit row only while both texts still read the same and gives it a new id; every other statement
  requires that row. A role, ban or owner that changed in between refuses all of it and it is
  decided again, three times at most. Posts, edits, reactions, typing and joins carry their own
  condition in the statement that stores them. Nothing is trusted from the client; what it is told
  it may do (`actions`) only shapes menus.
- **Standings.** Beyond membership a room keeps one row per person it has something to say about.
  Removing also deletes the member row, so the previous Worker does not readmit anyone.
- **At once.** Losing access, a timeout or a role leaves a _marker_ in the room: a message that was
  born deleted, whose author is the person. Streams read it with the changes they already read, so a
  quiet stream costs nothing more, and only the person's own streams act on it: they check access
  before sending anything else, and end or send the new standing.
- **Removed or banned.** Both end access, mentions, notifications and listing at once and refuse the
  password. A moderator lets someone removed back in; only the owner or staff lift a ban.
- **Leaving.** A private room needs its password again. A public one, which needs no membership, is
  put away: it is marked as left and its mentions no longer notify. Owners give the room to someone or delete it first.
- **Private rooms are closed to staff.** They cannot list, open, search or act in one, and its log
  is its own. A report shows them the one reported message its reporter chose to share, without
  context, as Slack does for conversations its reviewers are not in. From it they may delete that
  message or suspend its author, nothing else. Each opening of a report is recorded.
- **Log.** Append-only, by triggers that refuse updates and deletions within its year. It holds
  names as they were and no message text. A room's log shows "Dexera staff" rather than who.
- **First admin.** A command the operator runs against the database
  ([moderation](../engineering/moderation.md)); nothing a web request can reach makes one.
- **Suspension** lets people read, and leave, block, report and delete their own messages.

## What other products do

Read through search on 2026-12-01; only what the summaries stated is relied on.

| Product                                                                                                                    | Taken                                                                                |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [Discord permissions](https://docs.discord.com/developers/topics/permissions)                                              | Nobody acts on an equal or higher role; timeouts end by themselves, 28 days at most  |
| [Slack, review flagged content](https://slack.com/intl/en-gb/help/articles/25273135315347-Review-flagged-content-in-Slack) | A reviewer outside the conversation sees the flagged message alone                   |
| Telegram ([bug tracker](https://bugs.telegram.org/c/30714))                                                                | Removed people cannot return by the same link until an admin takes them off the list |

## Consequences

- An action writes about 15 rows; opening a room reads one or two rows more, only for people a room
  holds something about.
- During a rollback to the previous Worker, timeouts, suspensions and blocks do not hold, and people
  shut out of a public room can read it again. Private rooms stay closed to them, unless they still
  know the password.
- A suspended or timed out owner can delete their room but not give it away until it ends.
