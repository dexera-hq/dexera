# Alerts, notifications and the control center

Owner: Dexera maintainers | Reviewed: 2026-11-30

## Objective

The owner's request on 2026-10-10 adds Alerts as a third tool beside Era and Chat. People set
alerts on market values and are told when one triggers, with an in-app notification center and a
control center for how they are told.

In scope:

- Alerts on an instrument's price, 24 hour change or 24 hour volume, with a condition (crossing,
  crossing up, crossing down, greater than, less than), a level, a frequency (once, or every time
  at most once a minute), an optional expiration and an optional custom message.
- A tool tab with two inner tabs: Running (armed alerts) and Triggered (alerts that fired once
  and stopped, or expired). Create, edit, copy, restart and delete, and each view's menu to
  restart or delete all of its alerts at once.
- Server-side evaluation in the Rust API against the `MarketData` port, owner isolated, with a
  stored notification for each trigger.
- Chat mention notifications: a new message that mentions `@username` notifies each mentioned
  account that can read the room, other than the author, on the same stream and in the same
  notification center as alerts; people choose which kinds they see in the client.
- Toasts (Arc `toast-stack`), a notification center (Arc `notification-center` block) beside the
  account menu, which also opens it, and a control center beside them: Focus sessions
  (Session, Backtest, Research) that hide everything down to the counts, the kinds received
  (alerts, chat mentions) and a pause, Streaming, and the alert volume with deafening.

Out of scope: evaluation while no Dexera tab is open (needs the always-on runtime in
[open decisions](../../decisions/open.md)), email or push delivery, indicator or drawing alerts,
and alerts that place orders. An alert never grants execution authority.

## Acceptance criteria

1. Creating `BTC-PERP` price crossing up a level above the price, then moving the price across it,
   records one notification; the alert moves to Triggered for `once`, stays Running for
   `every time`, and a second crossing within a minute does not notify again.
2. Every route requires a session; one account cannot list, change, restart, delete or stream
   another's alerts or notifications (404 for another's id).
3. Invalid levels, expirations in the past or beyond a year, messages over the limit and the
   101st alert are refused with their own error codes.
4. Two streams for the same account record a trigger once, and both deliver it.
5. In the browser: the Alerts tab creates, edits, copies, restarts and deletes, one alert or a
   view's all at once; a trigger shows a
   toast, plays the chime unless deafened, and appears in the notification center; Focus hides
   toasts, the chime and the counts while notifications still collect, and the counts return
   when it ends; a kind turned off shows nowhere; Streaming blurs the email and messages.
6. `pnpm check`, `pnpm build` and the smoke suite pass.

## Design

- `apps/api/src/alerts`: types, validation, the pure `evaluate` step, routes and the stream;
  `alerts/store.rs` holds the `AlertStore` port and its memory adapter, `worker_entry` the D1
  adapter (migration `0004_alerts.sql`).
- An alert stores the side of the level its value was last seen on. Crossing conditions take the
  side at creation, so an alert set below the price only fires after the price dips under and
  rises again; greater and less than start without a side and fire as soon as the value is on
  their side. A value equal to the level keeps the previous side: a touch is not a crossing.
- The stream (`GET /v1/alerts/stream`) reads the account's alerts and new notifications in one
  D1 batch each second (since [stream reads](../active/stream-reads.md), when a version row
  moved), evaluates armed alerts against the ticker and writes a change only when
  a side flips or an alert expires. Each write is conditional on the alert's revision and the
  notification insert on that write, so concurrent streams record a trigger once; every stream
  sends notifications after its cursor, so every tab hears of it.
- Saving an edit restarts the alert. Restarting an alert whose expiration passed is refused; the
  interface opens the editor on the expiration instead. "Re-arm" became "Restart" (2026-10-10),
  in the interface and the API (`POST /v1/alerts/{alert}/restart`), as trading tools name it.
- Bulk actions (2026-10-10): `POST /v1/alerts/restart` and `POST /v1/alerts/delete` take the ids
  the person saw in a view, so an alert that changes view meanwhile is only touched if it was
  listed; restarting reads every side before writing, and skips running alerts and ones whose
  expiration passed.
- Notifications keep a copy of the alert's definition and the value that triggered it, so they
  read the same after the alert is edited or deleted. The daily cron deletes those older than 30
  days.
- Mentions (added 2026-10-10): `apps/api/src/notifications` owns the notification records, the
  `NotificationStore` port and the `/v1/notifications` routes; alerts and chat write their kind
  into one `notifications` table (created with `alerts` in migration `0004_alerts.sql`; a
  separate `0005` that moved the alert rows was folded into it before either shipped). `Notification` is a union on `kind` (`AlertNotification`,
  `MentionNotification`, an OpenAPI discriminator) and the list counts unread per kind. A post
  parses `@name` tokens (at most 10 distinct names), and the D1 batch that stores the message
  also stores a mention for each named account that can read the room, other than the author,
  copying the room's name, the author's name and picture and a one-line excerpt of at most 140
  characters. The simulation's posts notify the same way; edits do not. Deleting the message or
  the room deletes its mentions. The alert stream already sends every notification after its
  cursor, so mentions arrive live in every tab.
- Web: `features/alerts` owns the provider (stream, toasts, chime, Streaming's mark), the
  panel, the notification center and the control center. `app/dashboard` composes them with the
  shell and the terminal, which take slots, so features never import each other.
- The provider reconciles HTTP mutation responses and SSE records by update timestamp and
  monotonic trigger count. A delayed restart response cannot undo a trigger already received
  from the stream, including when updates share a millisecond. Full snapshots retain their
  server-provided membership and order while preserving newer known records for matching ids.
- Control center settings are a plain cookie, read on the server for the first render.

## Steps

- [x] API: migration `0004_alerts.sql`, `AlertStore` with memory and D1 adapters, routes, the
      evaluating stream, the cron cleanup; 9 unit and 18 integration tests (`tests/alerts.rs`,
      with a scripted market for exact price paths).
- [x] Contract: `pnpm contracts:generate`; client functions, guards and enums, with tests.
- [x] Web: route handlers, `features/alerts` (provider, panel, form, bell, control center,
      meter, chime), shell and terminal slots composed in `app/dashboard`; unit tests for the
      wording, level parsing and the controls cookie; `tests/e2e/alerts.spec.ts`.
- [x] Docs: backend, frontend, architecture, security, quality, product context, UI sources,
      index.
- [x] Verification: `pnpm check`, `pnpm build` and the smoke suite (see below).

Feedback on 2026-10-10: the panel's "Checked every second while Dexera is open" line was
removed (a badge shows only while the stream reconnects), and empty views fill the panel with
their message centered, as Chat's does. The bell became `BellIcon`, the notification center's
"View all updates" button was removed, and the notifications and control center moved into the
account menu: two entries that open their panels beside the account, with the unread count on
its picture. In the collapsed sidebar a panel opened under the pointer and closed at once,
because the closing account menu took focus back on pointer leave; the user menu now ignores
pointer focus moves while it closes, and a smoke test opens both panels there.

Feedback on 2026-10-10: the control center should behave like Arc's, not only look like it.
Arc's is Pro, so it was rebuilt from the live demo (structure, styles and documented behavior
read from the page, animations sampled while interacting): tiles toggle and chevrons grow a
tile into its detail with a shared layout morph; Focus became timed sessions with a mode
(Silent, Toasts only) and a length dial; Notifications gained a pause; the meter follows a
drag from where it is grabbed with rubber-banded ends. The text size meter was then removed
at the owner's request, with the setting, its cookie field and the root font size it set. The
cookie moved to version 2; older values fall back to the defaults. Repeated phone smoke runs
then showed the account menu's sheet staying open when Escape came right after the control
center closed: the closing popover's layer took the key. The user menu now closes on any
Escape from outside it while open.

Feedback on 2026-10-10: the control center should choose what and when, not how. Focus now
picks what a session is for (Session 90 minutes, Backtest 45, Research 60; the dial still
adjusts) and hides every notification, the counts on the account and its menu included, until
it ends, when the counts pop back. The Notifications detail chooses kinds (alerts, chat
mentions) instead of channels; a kind turned off shows nowhere, and the pause holds toasts and
the chime. System notifications were dropped with the channel switches. Presenting became
Streaming, which blurs what is marked `data-sensitive` (the email, alert messages, quoted chat)
and keeps them out of toasts. The volume icon deafens; setting a volume undeafens. The cookie
moved to version 3. Then, at the owner's request, the details lost their notes: Focus's line
about badges, the description of notifications that are on, and the footer about kinds.

Alerts list (2026-10-10, owner feedback): rows coming in were not smooth. Switching views kept
the old rows on screen while the new ones arrived, so both lists stacked and then jumped, and a
row that left only faded, then the rows under it snapped up. Now each view's list mounts on its
own and its rows rise in with a short stagger, and a row that arrives or leaves opens or closes
its height (clipped by its item) instead of relying on layout projection inside the scroll area.
A "..." menu beside New alert holds the view's bulk actions, and Re-arm became Restart. Both
toolbar buttons are ghost icon buttons with tooltips. A tooltip now hides when its button opens
a layer and stays hidden while it is open and when focus returns; the list and the empty state
cross-fade when a view's last rows leave or its first arrive.

Alert rows (2026-10-10, owner feedback): "Once · No expiration", the Triggered badge and
"Triggered 1 minute ago at 92,048.2" said little in the row. A running row now says Active in
green, with "Expiring soon" in amber when its expiration is under a day away ("soon" explains
itself in a tooltip); an expired row says Expired; a triggered row says nothing more. The
details moved to a card that opens on hovering the row, after TradingView's: instrument and
status, message, frequency, expiration, created, last triggered and the value then. The card
first led with the market and condition, which repeated the row, so that line was dropped.
Restart left its own line under a triggered row for the row's icon buttons, first among them.
An alert's toast lost Mark read and shows its market's logo instead of the info icon, centered
with its copy and close. The delete confirmation no longer says the notifications stay. Then: Restart's icon became
Recycle03, the delete button's confirmation opens over the row's text instead of pushing it
onto another line, and an alert's toast without a message shows only its title (no "Price
at ..."); the notification center keeps that line.
The notification center then lost its footer (the read count and Clear read): its toolbar
holds Mark all read and, in the All view only, Clear all read.

The alert form (2026-10-10, owner feedback): the market opens the market search (now
`components/market-search`, shared with the terminal's selector) instead of a select; what it
watches is a select, since more kinds of value will follow; the level's placeholder reads the
market's current value from the first update of its live stream (the ticker the API
checks alerts against), and changing the market empties a price or volume level; the hints
under Once and Every time are gone; and the expiration is Arc's `date-picker`, empty for never,
beside Arc's `time-picker` (5 minute steps, starting at the next one after now, disabled until a
day is picked). The hints under the level (the current value, how far the price is and whether
it fires at once) went too, at the owner's request; the placeholder carries the current value.
An edited alert keeps its exact expiration until the day or time changes. The time picker then left out
times already past on the first day (and past the limit on the last); changing the day moves
the time inside them, an expiration that passed opens empty, and the "Pick a time in the
future" error went with it. The New alert shortcut (Alt A) was dropped and its tooltip reads
New alert; the dot in "Active · Expiring soon" is no longer amber. "soon" is underlined with a
dotted border instead of a dotted text decoration, which Chrome left as trails while a row slid
up under a triggered one leaving.

Cleanup (2026-10-10): what the alerts code shared with the rest of the app moved to one place.
Times (`relativeTime`, which replaced the terminal's `formatAge`, `formatTime`, `formatMoment`,
`shortAge`, the picked-time helpers and the millisecond units) are in `lib/time.ts`; the 24 hour
change, a market's title, base and price precision before the catalog loads are in
`lib/market-format.ts`; stepped values (`snap`, used by the volume meter, the Focus dial and the
cookie) are in `lib/scale.ts`; and text as the API counts and stores it is in `lib/text.ts`,
so alert messages now replace a lone surrogate as chat messages do. Enum checks use the client's
`isOneOf`, notification kinds are derived from the contract's `Notification`, the duplicated
notification variant types and `isMetric`-style guards are gone, and ids are typed
(`InstrumentId`, `AlertId`, `NotificationId`). Every Hugeicons glyph goes through `Icon`
(`components/icon`) at Arc's stroke. The Next routes share `emptyResponse`, `serialParam` and
`cursorParam`, and notification helpers moved to `lib/server/notifications.ts`. In the API the
alert and room streams share `sse::polling` (the alert stream now also heartbeats on a quiet
first read and checks its session on the first read, as the room stream did), `wire_enum!` moved
to `schema` and also defines `Reaction` and the stored `NotificationKind`, a trigger's
notification is the alert's `AlertRecord::notice` rather than a field-by-field copy,
`shown_status` and `past_expiry` hold the expiry rule once, `Ticker::change_24h` the change,
`clock::days` the day arithmetic. Message ids, notification ids and revisions are the
contract's `MessageId`, `NotificationId` and `Revision` (Rust newtypes refused below their
minimum, and the generated TypeScript types in the client and the web), author names are
`AuthorName` everywhere and a mention's room name is a `RoomName`. The alert stream's `after` is
now optional rather than 0 for none. The Arc pickers count "HH:mm" times and days with
`lib/time.ts` too.

Review fixes (2026-10-11). Edits and single restarts no longer write the whole record without a
revision: an edit writes only the definition and what arming sets (`AlertStore::edit_alert`),
so a trigger recorded while it read the ticker stays in the history, and a restart goes through
`restart_alerts` with the revision it read, so a concurrent edit wins; `Expect::Any` is gone and
a stream's `update_alert` writes only the evaluation state. An every-time alert that cools down
holds back a firing move instead of recording its side, so a cross back within the minute fires
once the minute is up if the value is still there, rather than being lost. The stream opens
without market data and reads each instrument's ticker at once (`join_all`); a ticker that fails
holds back only its own alerts, so a market outage no longer stops mention delivery. Mark all
read and Clear read name the kinds they act on (`PATCH /v1/notifications` with
`NotificationKindsUpdate`, `POST /v1/notifications/clear` with `NotificationKinds`, replacing
`DELETE /v1/notifications`), and the web sends only the kinds the person receives. D1 reads
select only known notification kinds, so a newer kind cannot stall a stream's cursor. Editing
an alert whose level JavaScript writes in exponent notation (`5e-7`) fills the field in digits
(`levelField`), `sleep` removes its abort listener when it resolves, and the two unshipped
migrations are one.

## Validation

- `pnpm check` (format, architecture, docs, contracts, typecheck, harness, client and web tests,
  strict Clippy on both targets, Rust tests): passed.
- Browser walk-through on a local dev stack: signed up, created a crossing alert at the live
  price, saw it fire (toast with its message, Triggered 1, the bell's unread count), re-armed,
  edited (the level hint reported the distance), copied and deleted it; opened the
  notification center and the control center with its Focus detail; checked the phone top bar.
  Found and fixed: the bell's 42px trigger overflowing the sidebar, both bells sharing one open
  state (two popovers dismissing each other), Re-arm crowding a triggered row, and the control
  center's views overlapping while they switch.
- `pnpm build`: passed. `pnpm smoke` (ports 4317 and 4318, since a dev stack held the default
  ones): 46 of 48 passed; the alerts flow failed on both layouts because Arc's input renders a
  field error twice (for screen readers and on screen), which made the assertion ambiguous.
  With the assertion taking the first match, `pnpm smoke tests/e2e/alerts.spec.ts` passed 4 of
  4, desktop and phone.

- Control center rebuild (2026-10-10): `pnpm check`, `pnpm build` and `pnpm smoke` (ports 4317
  and 4318) passed, 51 passed and 1 skipped (the collapsed sidebar test on phones). Before the
  user menu fix, `pnpm smoke tests/e2e/alerts.spec.ts --repeat-each=3` failed 4 phone runs on
  the open sheet; after it, `--repeat-each=4` passed 28 of 28. In the browser: the panel
  without the text size meter, the Focus detail's morph (the panel grows to it smoothly
  beside the account), Escape returning to the chevron, and the Notifications detail.

- Mention notifications (2026-10-10): `cargo test` for the API (72 unit tests, and 8
  integration suites with 20 alert and 17 chat tests; new: mention parsing and excerpts, the
  contract's union and limits, mentions by room access, dedupe and the cap, edits, deletion of the message and room, the fallback name, both
  kinds on one stream with unread per kind, the notifications outage, simulated mentions),
  `pnpm lint:rust`, `pnpm contracts:generate` (the generator now enables Ajv's discriminator
  and no longer lets openapi-typescript annotate the committed document), `pnpm test:client`
  (union guards) and `pnpm check`: passed. On a local D1 (`wrangler dev` on a scratch state):
  migrations 0001 to 0005 applied (since folded into 0004), with alert rows and their ids
  carried over; mentions stored
  only for a private room's member, never the author or an outsider; an edit notified nobody;
  deleting the message and the room removed them; a mention reached an open alert stream; the
  simulation's batch stored mentions. That run also found that deleting a room with messages, or
  an alert with notifications, answered 404 after deleting it, because D1 counts the rows foreign
  keys change; both now take any change as done.

- Bulk actions and list motion (2026-10-10): `cargo test` (26 alert tests, new: bulk restart
  and delete, the outage changing nothing, owner isolation, malformed bodies),
  `pnpm contracts:generate`, `pnpm check`, `pnpm build` and `pnpm smoke` (ports 4317 and 4318):
  55 passed, 1 skipped. In the browser on a built stack: the view switch shows one list whose
  rows rise in turn, Restart all and Delete all leave through a cross-fade to the empty state,
  the confirmation names the count, and the "..." tooltip stays hidden while its menu is open
  and after Escape, then shows again on the next hover.

## Risks and follow-ups

- Alerts only evaluate while a stream is open: a crossing that happens and reverses while no tab
  is open is missed; one that holds is reported on the next open. Durable evaluation waits for
  the always-on runtime decision.
- Prices come from Hyperliquid in production since #172 ([ADR 0011](../../decisions/0011-hyperliquid-market-data.md)); browser tests use the mock.
- A mention copies the author's picture id; once they replace the picture it is no longer
  served, and the client shows initials.
- Simulated people mention each other, which stores notifications for simulated accounts in
  local development; the daily cron removes them after 30 days.

## Closing evidence (2026-11-30)

The six criteria are met, on the evidence above and by `apps/api/tests/alerts.rs` and `tests/e2e/alerts.spec.ts`. Merged
in #138.
CI run 46334988671 on `af5de04` (full scope) and Deploy run 46335381373 passed.
Production triggers were not checked. Evaluation with no tab open was out of scope and is in
[technical debt](../tech-debt.md).
