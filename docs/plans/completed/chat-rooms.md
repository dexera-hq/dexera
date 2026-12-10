# Chat rooms between people

Owner: Dexera maintainers | Reviewed: 2026-12-10

## Objective

From the owner's request on 2026-10-10: add a tool next to Era in the terminal's tool panel
for chatting with other people rather than an AI. A room picker lists rooms; anyone can create
a room with a name and, to make it private, a password. Public rooms are listed to everyone and
open to join freely. Private rooms are never listed outside the room: the only way in is the
room's name and password. The open room is a chat laid out like Discord's: messages on the left
without bubbles, each run by one author under their picture and name.

On 2026-10-10 the owner added Discord's message actions (a floating toolbar over a hovered
message: reacting and copying for anyone, editing and deleting for the author), a typing
indicator at the composer's top left, "No room joined" wording without a Browse rooms button,
and a simulation of people chatting around the clock in several rooms, with ordinary usernames
and varied pictures, to develop against.

Out of scope at first: leaving rooms, moderation (kicking, reporting, blocking, deleting others'
messages), threads, unread counts and notifications.

## Decisions

- **Storage and delivery.** Rooms, members and messages are D1 tables
  (`apps/api/migrations/0003_chat.sql`) behind a `ChatStore` port, with a memory adapter for
  tests. New messages reach the browser as a server-sent event stream, like the market stream:
  the API reads the room's latest revision in one indexed row, each second while something happens
  and every two seconds while quiet, with who is typing (every other read while nobody is), and
  runs the full message query only when something changed after the client's last revision
  ([stream reads plan](stream-reads.md)). It sends a heartbeat every 15 seconds and ends by itself
  within about a minute, before its invocation's query limit;
  clients reconnect from the last revision they saw, so nothing is missed. This keeps the
  existing transport (Next passes streams through) and needs no Durable Objects. The cost is
  one cheap D1 round trip per open stream every one or two seconds; revisit with Durable Objects
  or WebSockets when rooms get busy.
- **Private rooms.** A password makes a room private. It is stored as an HMAC-SHA256 digest
  keyed by `AUTH_SECRET` and bound to the room id (`RoomPasswordDigest`), compared in constant
  time. A slow password hash (Argon2, scrypt) was not used because Worker CPU time per request
  is small; the keyed digest means a database copy alone cannot test guesses. Looking a room up
  by name is limited to 10 per account per 15 minutes, and password checks against one room to
  20 per 15 minutes from every account together (`Exact::GuessRoomPassword`), each counted
  before the check, so spreading guesses over many accounts gains nothing. The price: someone
  guessing can make a private room's newcomers wait out the window; its members are unaffected.
  A wrong name, a wrong password, a missing or malformed one all get the same 403 (malformed
  input spends nothing, since it can match no room), and a private room's id answers 404 to
  anyone outside it, exactly like an unknown id. A public room joins without a password. Room
  names are unique across public and private rooms (ignoring case and spacing), so creating a
  room can reveal that a private room with that name exists; being told a name is taken
  therefore spends a lookup like joining does.
- **Membership.** Public rooms need no membership: anyone signed in may read and post. Joining
  a private room records a member row; the creator needs none.
- **Names and pictures.** Accounts had no profile, and showing email addresses (or their local
  part) to other people would leak private data. A first version let people choose a chat name
  and upload a picture from the room picker, with pictures as base64 in D1. On 2026-10-10 the
  owner moved both out of the chat: authors now appear under the unique username chosen at sign
  up ([ADR 0008](../../decisions/0008-usernames-and-passwords.md)), or a generated
  `Trader 3F9A1C2B77D0` for an account made before usernames (48 bits of the account id: the
  client tells authors apart by name), and their account's profile picture, kept
  in R2 ([ADR 0009](../../decisions/0009-r2-profile-pictures.md)) and shown in Arc's `Avatar`
  beside every message; initials stand in when there is none. A settings page will change
  names and pictures; the picture routes (`/v1/account/avatar`) already exist for it.
- **Room search.** The first version listed rooms in the panel with Create room and Join
  private room above them. On 2026-10-10 the owner moved them into a command palette like the
  market search, opened from a room switcher at the top of the chat; the panel keeps the room.
- **Message layout.** The first version drew Era's bubbles, the person's own on the right. On
  2026-10-10 the owner asked for Discord's layout: no bubbles, every message on the left, and
  the author's picture and name only where the author changes from the message before.
- **Deleting rooms.** Added on 2026-10-10 at the owner's request: a trash button replaces the
  Yours badge on rooms the person created and asks to confirm. `DELETE /v1/chat/rooms/{room}`
  deletes only where the person is the owner, in one statement whose `ON DELETE CASCADE`
  removes the members and messages. Someone who can open the room but did not create it gets
  403 `room_not_owned`; anyone else gets the usual 404, so private rooms stay hidden. Every 15
  seconds, open streams check the room and their session, and end once either is gone, so the
  reconnect's 404 or 401 tells the client. Deleting frees the name and a slot toward the 20-room limit.
- **Message actions.** Hovering, focusing or tapping a message shows Arc's floating button
  group on its top edge: Add reaction, Reply and Copy text for every message, Mention for
  someone else's (it puts `@username` in the composer, client side), Edit and Delete for the
  person's own. Only authors edit or delete (403 `message_not_owned` otherwise). A deletion
  clears the text and reactions but keeps the row, so streams can report it. Replies name a
  message in the same room and show its author and first 100 characters above them. Reactions
  are a fixed set of eight (`Reaction`: like, love, laugh, wow, sad, fire, rocket, eyes), each
  counted once per person, so paths and storage never hold arbitrary emoji. A reaction is
  stored or removed only on a live message of the room the request names.
- **Changes by revision.** With edits, deletions and reactions, a message can change after it
  is sent, so streams can no longer resume by id. Every change gives the message the room's
  next revision (`MAX + 1` in the statement that makes it; D1 serializes writes), replies to an
  edited or deleted message get one too (an edit's 50 newest; an edit or reaction that changes
  nothing gives none), and streams send changes after the client's last
  revision: a `message` event replaces the client's copy, `deleted` removes it. Clients ignore
  changes to messages older than the page they hold.
- **Typing.** `PUT /typing` marks the person typing for 6 seconds and clients renew it every 3
  while the draft has text; posting or emptying the draft clears it. A mark keeps when it
  started until it lapses, and people are listed in that order, so renewals never reorder the
  list or send a new event. Streams read the marks with the revision check (every other one
  while nobody types) and send `typing`
  with the other people's usernames when they change.
- **Migrations.** Nothing of the chat or account profiles had shipped, so on 2026-10-10 the
  four migrations written along the way were folded into two with one definition per table:
  `0002_account_profiles.sql` (usernames, passwords, pictures) and `0003_chat.sql`. A local
  database made before then must be deleted (`apps/api/.wrangler/state`) so `pnpm dev`
  recreates it.
- **Simulation.** `CHAT_SIMULATION=mock` (local only) plays forty simulated people in seven
  public rooms, deterministic from the room, a two-minute scene and a seed, quoting the
  simulated market and answering real people. It writes accounts, rooms, messages and
  reactions through a `SimulationStore` port, so the chat treats them like any other; see
  [the backend guide](../../engineering/backend.md#providers-and-mocks) and the amendment to
  [ADR 0006](../../decisions/0006-mock-providers.md).
- **Limits.** Room names 3 to 40 characters (letters, digits, spaces and `. _ - '`), room
  passwords 6 to 64, messages 1,000 characters of plain text. Each account may
  own 20 rooms and post 30 messages a minute; both are checked in the statement that stores
  them, as is the same longer text a fourth time in a minute. Since 2026-11-30 edits, reactions,
  typing marks, people mentioned and rooms created have limits of their own, counted in memory
  ([ADR 0016](../../decisions/0016-rate-limits.md)). The rooms list holds 200; history pages hold 50.
- **Frontend placement.** The tab is part of `features/terminal` because feature siblings may
  not import each other and the terminal composes its tabs.

## Acceptance criteria

- [x] A Chat tab beside Era in the terminal's tool panel.
- [x] The room picker shows public rooms and the private rooms the person created or joined; it
      never lists other private rooms.
- [x] Create a public room, or a private one with a password; names are unique ignoring case.
- [x] Join a private room only with its exact name and password; a wrong password, unknown name
      or malformed value is refused the same way, and attempts are rate limited.
- [x] A private room's messages, posts and stream answer 404 to people outside it.
- [x] The room shows messages oldest first on the left, each author's profile picture
      (initials when they have none), username and time opening their run of messages, loads
      earlier pages on request, and receives new
      messages live, reconnecting with backoff.
- [x] Failure states: storage outage (503 and a retry), signed out (sign in), a room that
      cannot be opened (back to rooms), a refused or rate-limited send (kept with Try again).
- [x] A room's creator can delete it after confirming, with its members and messages; others
      cannot, and people in it see it gone within a heartbeat.
- [x] A hovered, focused or tapped message offers reacting, replying and copying, mentioning for
      others' messages, and editing and deleting for the person's own; others see each change
      live, and replies to a deleted message say so.
- [x] Others see who is typing at the composer's top left, until it lapses or they post.
- [x] With no room joined, the panel says so without a Browse rooms button.
- [x] In local development, simulated people with varied pictures chat in seven public rooms at
      any hour and answer real people.
- [x] Leaving rooms, and moderation, reporting and blocking: added on 2026-12-01 at the owner's request
      ([plan](chat-moderation.md), [ADR 0017](../../decisions/0017-chat-moderation.md)).

Names and pictures moved out of the chat on 2026-10-10; the evidence for that change is in
[the accounts plan](../completed/usernames-passwords-pictures.md).

## Evidence (2026-10-10, first version)

| Command                                    | Result                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------ |
| `cargo test --workspace --locked`          | Passed, including 7 chat integration tests and new unit tests                        |
| `pnpm lint:rust`                           | Passed for native and `wasm32-unknown-unknown`                                       |
| `pnpm contracts:generate`                  | Regenerated; 7 chat operations and their schemas                                     |
| `pnpm test:client`, `pnpm test:web`        | Passed (chat client requests and stream parsing; merge and name helpers)             |
| `pnpm typecheck`                           | Passed                                                                               |
| `pnpm build`                               | Passed; the five chat route handlers built                                           |
| `pnpm smoke`                               | 34 passed on desktop and phone, including two people with pictures in a private room |
| `pnpm dev`, a browser and `curl` as a peer | Public room listed, private hidden; join refused then accepted; live message         |

In the local stack, before the migration was applied, `GET /v1/chat/rooms` answered 503 with
the chat outage message, as intended. A headless Chromium run created a private room (a short
password was refused inline), posted to it, and showed the picker and the room at 1280 and 390
pixels wide; the other account's list did not include the room. A second run with two people
uploaded 600 by 400 pictures through the profile dialog; each showed cropped beside their
messages for the other (`.artifacts/chat-check/pictures.png`).

## Evidence (2026-10-10, message actions, typing and simulation)

| Command                             | Result                                                                                                                                                                                                             |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cargo test --workspace --locked`   | Passed, with chat tests for edits, deletions, replies, reactions, typing, revisions and the simulation through the routes, and simulation unit tests (content validity, windows that add up, typing)               |
| `pnpm lint:rust`                    | Passed for native and `wasm32-unknown-unknown`                                                                                                                                                                     |
| `pnpm contracts:generate`           | Regenerated: six new operations, `Reaction`, `RoomReply`, `RoomMessageEdit`, two error codes                                                                                                                       |
| `pnpm test:client`, `pnpm test:web` | Passed (new client requests; revision merging, reaction toggles, typing labels)                                                                                                                                    |
| `pnpm smoke chat`                   | 6 passed on desktop and phone: toolbars for own and others' messages, a reaction, a reply, a mention, an edit, a deletion seen live by the other person, typing, and the simulated Lobby with typing and new lines |

Screenshots of the toolbar, picker, reply bar and the simulated Lobby with photos and drawn
pictures are in `.artifacts/chat-actions/`.

## Evidence (2026-10-10, review fixes)

A code review found per-account-only password guessing, streams outliving their session,
typing order flipping on renewal, public joins needing a password, a cross-room reaction
removal in D1, 16-bit generated names, sign up spending the code before refusing, a reaction
rollback overwriting newer copies, a full message query every second per stream, and four
unreleased migrations for two tables. All are fixed as described above.

| Command                                     | Result                                                                                                                                                                                                                |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cargo test`, `cargo check --target wasm32` | Passed, with new tests for the per-room guess limit, lookups on taken names, public joins, streams ending with their session, typing order, reactions named under another room and a refused sign up keeping its code |
| `sqlite3` on the migrations                 | Schema loads; the reaction removal, typing renewal and code-guarded registration statements behave as intended                                                                                                        |
| `pnpm check`, `pnpm build`                  | Passed                                                                                                                                                                                                                |
| `pnpm smoke`                                | 44 passed on desktop and phone, including signing up with an address that has an account, on a fresh local D1                                                                                                         |

## Evidence (2026-10-11, PR 139 CI repair)

GitHub Actions [run 38124683980](https://github.com/dexera-hq/dexera/actions/runs/38124683980)
passed the portfolio animation regression but failed the desktop simulation test while
waiting 120 seconds for typing. Natural scenes depend on time, awake participants and a
probability draw; they do not promise a message within that window. The test now sends a
unique mention to `mira_k`, which the existing simulation always answers, checks typing with
100 ms polling, and requires the streamed reply to quote that exact message. The initial
history, reaction picker and mention dismissal checks remain. No application code changes.

- `pnpm exec biome check tests/e2e/chat-actions.spec.ts` and `pnpm typecheck`: passed.
- `CI=true DEXERA_API_PORT=23846 DEXERA_WEB_PORT=23847 pnpm smoke tests/e2e/chat-actions.spec.ts --workers=2`:
  all four desktop/phone cases passed without retries. Artifacts:
  `.artifacts/e2e-2026-10-11T13-15-16.899Z-2227/`.

## Evidence (2026-10-12, deterministic simulation smoke test)

PR #140's CI run `38161307583` passed the static checks, unit tests and build, but the
desktop simulation smoke test timed out waiting for spontaneous typing. Two-minute scenes
can be quiet, so activity within that window is not guaranteed. The smoke test now mentions
the seeded `mira_k` account, checks live typing, and waits for the reply to this visitor's
message rather than counting unrelated posts. Background scene generation remains covered
by the simulation's deterministic Rust tests.

- `pnpm build`: passed.
- `cargo test -p dexera-api --locked mock::chat::tests`: 7 passed.
- `pnpm smoke tests/e2e/chat-actions.spec.ts --grep 'simulated people'` with `CI=true` and
  isolated local ports: 2 passed, desktop and mobile.
- `pnpm exec biome check tests/e2e/chat-actions.spec.ts`: passed.

## Closed (2026-12-10)

Every criterion is met on `main`. The rooms, actions, typing and simulation merged in #136, and the
last criterion with [chat moderation](chat-moderation.md) in #202, #203, #205, #206 and #213, which
closes with this plan. Delivery reads were cut in #190 ([stream reads](stream-reads.md)). CI run
46334988671 on `af5de04` (full scope) and Deploy run 46335381373 passed, and CI run 48481011473 on
`f30ce44` passed with `apps/api/tests/chat.rs`, `apps/api/tests/moderation.rs` and the chat browser
tests.

## Remaining risks

- Each open stream still makes one cheap D1 round trip every two seconds while quiet, every second
  otherwise, growing with viewers rather than activity. Move delivery to a per-room Durable Object before launch.
- Room passwords use a keyed fast digest rather than a slow hash; a leak of both the database
  and `AUTH_SECRET` would allow offline guessing of weak passwords.
- Limits on reactions, edits, typing and mentions are counted per isolate, so an account that
  reaches several gets the allowance in each. Posting, repeats and joining are exact. Deleting
  messages has only its route class's limit.
- The simulation fetches pictures from public avatar services in local development; offline,
  people show initials. Its lines and the people's pictures are not moderated content, but they
  are fixed in the source and never reach production.
- Messages are kept indefinitely; a retention policy is not decided.
