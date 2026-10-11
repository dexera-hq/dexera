# Frontend

Owner: Dexera maintainers | Reviewed: 2026-10-11

Use Next App Router and server components by default; put interaction in small client components.
Keep Rust-owned behavior behind the shared API client. Route handlers validate shape and origin,
bound requests and translate safe transport failures without exposing upstream internals.
In production the app runs on a Cloudflare Worker through OpenNext; see
[deployment](deployment.md). Use only Node APIs that OpenNext supports on Workers.

Follow the [import map](../../ARCHITECTURE.md). Do not add a second state/router/UI system for
an isolated feature. Choose state tooling when the first real interaction shows a need.

## Routes

| Route                                                                        | Purpose                                                                                          |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `/`                                                                          | Waitlist landing page. The form validates but stores nothing yet.                                |
| `/login`                                                                     | Sign in (`login-centered`) and sign up (`signup-form`) over a shared photographic page; `?next=` |
| `/sign-in`                                                                   | Permanent redirect to `/login`                                                                   |
| `/status`                                                                    | API readiness check through the web proxy                                                        |
| `POST /api/auth/code`                                                        | Sends a code to sign in, or to confirm a sign up (checks the username)                           |
| `POST /api/auth/registration`                                                | Signs up with the code, a username and a password; sets the cookie                               |
| `POST /api/auth/password`                                                    | Signs in with a username or address and a password; sets the cookie                              |
| `POST, DELETE /api/auth/session`                                             | Signs in with a code and sets the session cookie, or signs out                                   |
| `PUT, DELETE /api/account/avatar`                                            | Set or remove the account's profile picture (no UI yet)                                          |
| `GET /api/avatars/[avatar]`                                                  | A profile picture, with the API's type and headers                                               |
| `GET /api/health`                                                            | API readiness (`/readyz`)                                                                        |
| `/dashboard`                                                                 | Redirects to the first dashboard section, the terminal                                           |
| `/dashboard/terminal`                                                        | Trading terminal: chart and tool panel (`?instrument&interval`)                                  |
| `GET /api/market/instruments`                                                | Instrument catalog (all market routes need the session cookie)                                   |
| `GET /api/market/candles`                                                    | Candle history, validated query                                                                  |
| `GET /api/market/stream`                                                     | Live updates; the API's event stream passed through                                              |
| `POST /api/assistant`                                                        | Streamed assistant reply for the session cookie's account                                        |
| `GET, POST /api/chat/rooms`                                                  | Room directory, or create a room                                                                 |
| `DELETE /api/chat/rooms/[room]`                                              | Deletes a room the person created                                                                |
| `POST /api/chat/memberships`                                                 | Join a room by name and password                                                                 |
| `GET, POST /api/chat/rooms/[room]/messages`                                  | A page of messages, or post one                                                                  |
| `PATCH, DELETE /api/chat/rooms/[room]/messages/[message]`                    | Edit or delete the person's own message                                                          |
| `PUT, DELETE /api/chat/rooms/[room]/messages/[message]/reactions/[reaction]` | Add or remove a reaction                                                                         |
| `PUT, DELETE /api/chat/rooms/[room]/typing`                                  | Show the person typing, or stop                                                                  |
| `GET /api/chat/rooms/[room]/stream`                                          | Changes and typing; the API's event stream passed through                                        |

Page paths are named once in `src/lib/routes.ts` (`ROUTES`); links, redirects and the sign-in
return path read them. `src/lib/web-api.ts` is the contract of the API routes: their paths,
response types and guards, shared by the handlers and the browser, and `src/lib/web-client.ts`
makes the browser's requests to them (`webJson`, `webStream`, `RequestFailed`). Requests
give up after one shared timeout unless they set `timeoutMs`; streams run until they end or
the caller aborts, and the API client bounds its own requests the same way. Errors use the
Rust API's `ErrorResponse` shape, so one guard reads errors from either. Handlers validate
request bodies with the guards generated from the Rust contract (`isEmailCodeRequest`,
`isSessionRequest`, `isAssistantRequest`, the chat request guards), and read its limits and
error responses from
`API_LIMITS` and `API_ERRORS`, rather than restating them.

`src/lib/server/api.ts` picks the API transport: `DEXERA_API_ORIGIN` locally, otherwise the
`API` service binding. Every API route except `/api/health`, which answers the status page in
`HealthResponse`'s shape, is wrapped in `apiRoute`. It turns transport or contract failures
into a logged, user-safe 503 in its domain's wording (unlogged when the visitor left);
state-changing routes set `sameOrigin`, which first requires an `Origin` matching the `Host`
header. `withJson` bounds and validates bodies, `withSession` answers 401 without a session,
and `resultResponse` passes the API's answer on. Dynamic chat routes check their `[room]`
segment with `isRoomId` and answer a malformed one as the API answers a room the person cannot
open (`API_ERRORS.unknown_room`). `RequestFailed` carries the error's `code`, so forms can put
an error beside the field it concerns. In `lib/web-client.ts`, `errorCode` reads that code from
any failure, `isRefused` tells a 4xx (retrying will not help) from a transient failure, and
`webEmpty` requests a route that answers 204. The session token lives in the
`__Host-dexera_session` HttpOnly cookie; scripts never see it, and the server accepts only
values matching the contract's `SessionToken`.

## Dashboard

Every dashboard section renders inside `features/dashboard`'s shell, mounted by
`app/dashboard/layout.tsx`. Wide screens get a sidebar (wordmark, section links, account) that
collapses to an icon rail with tooltips; the choice is kept in the `dexera_sidebar` cookie so
the server renders the same width. Phones get a top bar with the account and a navigation
drawer. The account uses Arc's `user-menu`; signing out returns to `/login`. Add a section by
creating `app/dashboard/<section>/page.tsx`, its path in `ROUTES` and an entry in
`features/dashboard/nav.ts`; `/dashboard` opens the first entry.
The dashboard is signed-in only. Each page calls `requireAccount(<its path and query>)`, which
redirects a signed-out request to `/login?next=...` on the server. The layout cannot read the
URL, so for a request without a session it renders no page and `LoginRedirect` sends the
browser to sign in with the current URL. `/login` returns to `next` after a successful sign in
(immediately when already signed in); `safeNext` in `src/lib/login.ts` accepts only dashboard
paths on this site. If a session ends while a page is open, the next market or assistant
request answers 401 and the page goes to sign in, returning afterwards; an open chat stream
ends within 15 seconds and its reconnect does the same. Signing up with an address that already
has an account signs in to that account with the same code (`register` in
`features/auth/api.ts`), since a refused sign up leaves the code unspent.

The authentication page opens both modes on Arc's free `login-centered` method chooser:
passkey first, email fallback and Google/Apple/GitHub. Password sign-in is a separate state
of that same card. WebAuthn/OAuth are not implemented; passkey sign-in and provider buttons
show an inline unavailable message and never invoke the block's simulated success. The owner chose the
interface first, with these integrations deferred. The header mode switch underlines on
hover; footer status is only announced to assistive technology.

Passkey sign-up opens an explicitly labelled interactive preview: username, email, a code,
then passkey creation. All are states inside the same card. Code `482913` is disclosed in
the verification state; incorrect codes, resend cooldown, back navigation and cancellation
are supported. The preview has its own in-memory values and timers, has no network or
credential calls, and never invokes authentication callbacks or the dashboard return path.
Completion says no account or passkey was created. Switching modes discards the preview.
See the [preview plan](../plans/completed/passkey-signup-preview.md).

Email registration still uses `signup-form` and `password-field` with the existing backend.
Registration details remain in the shared auth flow so editing an email
or correcting a field refused during verification preserves the form. Password strength is
advisory, and both password fields have a reveal control. The original monochrome mountain
photo is a preloaded local WebP. The card uses semantic surface tokens with backdrop blur
and a solid fallback. Page-local corner tokens match the Arc references; the dashboard's
compact corners are unchanged. See the [redesign plan](../plans/completed/auth-page-redesign.md).
The [method chooser refinement](../plans/completed/auth-method-chooser.md) records the follow-up.

## Trading terminal

`features/terminal` composes the page: the chart column, with a header (market button,
interval control, a warning badge while the stream reconnects, and on the right the last price
and 24 hour statistics) over the chart, beside a full-height tabbed tool panel (`side-panel.tsx`). Each tab
is one component; panels stay mounted so switching keeps their state. The first tab is the
assistant chat; the second, Chat, is chat between people. Add a tab by appending to the `tabs` list in `terminal.tsx`.

- The market button shows the asset's logo and a Cmd K (Ctrl K) hint, and opens
  `instrument-picker.tsx`, a market search in a dialog (Arc `command-palette`) filtered by type
  with Rare UI's `gooey-nav` as a radio group; the shortcut opens it anywhere on the page. Asset
  logos (`market-logo.tsx`) are static SVGs in `public/assets/markets/`, with a monogram for
  assets that have none. Prices roll with Rare UI's `animated-counter`; the tool panel's tabs
  are `gooey-nav` with tab semantics.
- The market header and the tool tabs share one bar height (`--terminal-bar`), and every
  control in those bars is `--control-height-sm` tall, so they line up across the columns.

- `use-market.ts` loads 300 candles, then streams updates. Live ticks go to the chart through
  its imperative `update`, and the ticker through a `TickerFeed` that only the header's quote
  reads (`useTicker`), so a tick re-renders neither the page nor the panel. History pages load
  as the view nears the oldest candle. When a stream's first event shows that a candle closed
  unseen (before the stream opened, or while disconnected), recent candles are refetched; if
  they do not reach the stored ones, the history reloads instead of drawing a hole. Streams
  reconnect with jittered backoff, and a stream that ends without an event counts as a failure.
- `use-assistant.ts` sends recent history with each question and streams reasoning, tool
  calls, citations and text; `reply.ts` builds a reply from its events (`applyEvent`). The
  assistant is called Era (`SITE.assistant` in `lib/site.ts`; the API's outage message uses the
  same name), and the UI names
  it Era rather than "the assistant" (the tab, greeting, placeholder and errors). The chat reads
  as a conversation: replies sit beside Era's avatar, the person's messages beside theirs. The
  avatar is the bloub port (`components/bloub`), a blue hexagon driven by `assistant-mood.ts`:
  dots while it reasons, orbiting rings while a tool runs, an attentive face while it writes,
  a wink when done (an "!" and a sad face on error), then rest with an occasional playful act.
  Each state holds at least 2 seconds and only the latest request follows. On the empty
  conversation its eyes follow the pointer; in the conversation they never do. Older replies
  keep a still frame. Reasoning and tool steps (AI Elements `reasoning` and `chain-of-thought`) collapse
  once it answers. Each `[n]` is a small marker that opens an Arc hover card with the source.
  Replies render as plain text, never as HTML. A finished reply's time and copy button fade in
  while it is hovered or focused (always shown on touch screens). Suggested questions scroll
  sideways above the composer, without a scrollbar. The composer uses `ChatComposer`'s
  `stacked` layout: the text above a toolbar with a plus beside the send button. The plus
  opens an Arc dropdown menu of account data to attach (latest trade, open positions, open
  orders, portfolio; `assistant-attachments.tsx`). Picking one puts it into the text at the
  caret as a chip with the kind's icon and border hue (`ChatComposer`'s `tokens`), and the caret
  returns after it; picking it again or deleting it from the text removes it. The sent message
  shows the chips where they were: a turn stores only the question's parts (words and
  attachment kinds in order), from which the text the API reads and the attachments it gets are
  derived. A question is cut to the API's 2,000 characters before it is stored, so the bubble
  shows what was sent. Suggested questions send only their own words. Only the kinds are sent:
  the API reads the data for the signed-in account and cites it like other evidence. The send
  button is an up-right arrow that becomes Stop while a reply
  streams. The log uses `ScrollArea`'s thin scrollbar. New conversation, at the panel's top
  right, stops any reply and clears the turns and the draft; nothing is stored server-side.
- Chat (`rooms-chat.tsx`) has a room switcher at its top, drawn like the market selector, that
  names the open room and opens the room search (`room-search.tsx`): an Arc command palette in
  a dialog, like the market search, listing the person's private rooms and then public rooms, filtered by name; private rooms of
  others are never listed. Rooms the person created end with Rare UI's delete button (the
  palette's `action` slot, beside the row's option rather than inside it): the bin opens a
  confirm and a cancel in place (Escape closes only the confirmation), confirming deletes the
  room, and the row leaves the search once it is gone, focus returning to the search field (a
  failure shows above the results; a room already gone counts as deleted), and the room closes
  if it was open. Others in a deleted room see it gone when their stream's
  next heartbeat ends it (up to 15 seconds).
  Create room and Join private room sit above the results and open Arc dialogs
  (`room-dialogs.tsx`). Creating a room asks for a name, with a Private checkbox (Arc checkbox)
  opposite the Create room button that reveals a password field; errors sit beside the field
  they concern. With no room joined, the panel says "No room joined" and the room switcher is
  the way in. A room (`room-conversation.tsx`, messages in `room-message.tsx`)
  lays messages out like Discord: plain text on the left with no bubble, everyone's own included.
  The messages rest on the bottom of the log, so a room's first message appears just over the
  composer and later ones push it up.
  A run of messages by one author (`startsRun` in `rooms.ts`; a reply or a gap of seven minutes
  starts a new one) opens with their Arc avatar (their
  profile picture, or the initials of their username when they have none), username and time;
  the rest of the run sits under it, each time shown in the avatar's column on hover. A reply
  shows the message it answers on a line above (jumping to it when shown, or saying it was
  deleted), `@username` mentions are set apart, edited messages say so, and reactions sit under
  the text as chips that toggle the person's own. A reaction shows at once; if saving it fails
  it is taken back, unless the stream brought a newer copy of the message meanwhile
  (`restoreMessage` in `rooms.ts`). Hovering a message (tapping on touch, or
  focusing it; arrow keys move between messages) shows Arc's floating button group on its top
  edge: Add reaction (an Arc popover of eight reactions anchored to the toolbar), Reply and Copy
  text for every message, Mention for someone else's, Edit for the person's own, and beside the
  toolbar Rare UI's delete button on the person's own.
  While its reaction picker is open, the message keeps the toolbar however the pointer crosses
  other messages.
  Editing turns the person's own text into a full-width field in place, as in Discord, with
  "Escape to cancel · Enter to save" under it (Arc's inline edit with Dexera's `hint` actions;
  the up arrow in an empty composer edits the person's last message, and leaving the field
  saves it). The edit shows at once and, if it fails, rolls back, gives the server's reason and
  offers Try again. One rule in `rooms.ts` covers sending and editing: `messageText` trims the
  text as the API stores it, and `messageError` refuses an empty or too-long message, counting
  code points as the API does. A message too long to send stays in the composer, with why,
  rather than being cut. Deleting asks in place: the bin opens a confirm and a cancel; a message already
  deleted from another tab counts as deleted (`useRoom`'s `remove`).
  Replying puts a bar over the composer; who else is typing shows at the composer's top left
  with Arc's typing dots, and the composer tells the room while the person types (renewed every
  three seconds, stopped when the draft empties or is sent). The composer's text box is Arc's
  mention input: typing @ suggests whoever is typing, then the authors of the loaded messages,
  most recent first, with their pictures and when they last wrote (`mentionCandidates` in
  `rooms.ts`); choosing one, or Mention on a message, inserts `@username` as one token. Someone
  who has not written in the loaded messages or is not typing is not suggested yet; the room has
  no member list.
  `use-room.ts` loads the newest 50, then streams every change from the last revision the
  history or stream delivered (never the person's own change, which could skip others' made just
  before it) with jittered backoff (a Reconnecting badge meanwhile): new and changed messages
  replace older copies by revision, deletions remove them, and changes to messages older than
  those loaded wait for their page (`rooms.ts`). Reactions show at once and settle to the
  server's count. Earlier pages load on request. A failed send stays above the composer with Try
  again; a failed action shows above it with Dismiss; a room that
  can no longer be opened offers Choose another room. The design is in
  [the chat plan](../plans/active/chat-rooms.md). Names and pictures are not edited in the chat;
  a settings page will set them (the picture routes already exist).
- Every event is validated in the browser with the contract's guards (`readEventStream`).
- `components/trading-chart` wraps Lightweight Charts behind Dexera's own `ChartBar` props
  ([ADR 0007](../decisions/0007-interim-chart-library.md)), with colors read from the tokens.

Without a market data
provider (production today) the page shows an error with a retry.

## UI, icons and theme

[Arc](https://uiarc.dev/) is the primary component library ([ADR 0004](../decisions/0004-ui-library.md)).
Before writing UI, read the vendored skill in `.claude/skills/arc/SKILL.md` (agents load it
automatically) and pick an Arc component or block. Install from `apps/web`:

```sh
pnpm exec shadcn view @uiarc/<id>
pnpm exec shadcn add @uiarc/<id>
```

Use another registry only for a specific pre-made component Arc lacks. Icons come only
from free Hugeicons (`@hugeicons/react`, `@hugeicons/core-free-icons`). Record installed source,
hashes and deliberate changes in [UI sources](../../apps/web/UI-SOURCES.md), and keep licence notices.
Prefer documented props, composition and `className` over editing registry internals.

The theme is black and white: `<html data-theme="dark" data-accent="neutral">`, Arc's
`foundation.css`, then `src/app/theme.css`. Use semantic tokens (`--background`, `--surface`,
`--foreground`, `--text-secondary`, `--border`, ...) rather than raw colors. The one exception is
the assistant's avatar (`--assistant` blue shading to `--assistant-highlight` cyan, with
`--assistant-eye`), so the AI's presence stands out; the chart's `--market-up` green and
`--market-down` red candles; the hue of each kind of attached account data
(`--attachment-trade`, `--attachment-positions`, `--attachment-orders`,
`--attachment-portfolio`), on its chip's icon and border only; and asset logos, which keep their brand colors. Corners stop at 10px
(`--radius-control`, the tool tabs' radius): use `--radius-control` or `--radius-small`, and keep
`--radius-pill` for true circles such as avatars. Every style is a
CSS module on those tokens; `src/app/globals.css` only resets elements. There is no Tailwind: port
a Tailwind-based registry component to a CSS module ([ADR 0004](../decisions/0004-ui-library.md)).
Product name and description come from `src/lib/site.ts`. Copy is sentence case with no eyebrow labels and no em dashes.

## Motion and media

Motion comes from `motion/react`; Arc presets live in `src/components/arc/lib/motion-tokens.ts`.
The root provider respects reduced motion. Custom decorative motion must also honor reduced
motion and pointer/hover capability. Prefer transform/opacity; preserve keyboard operation,
visible keyboard focus, accessible labels and 44 pixel touch targets.

The landing background (`public/media/waitlist-*.mp4`) is encoded as a ping-pong: the clip plays
forward and then reversed, without repeating the turning frames, so the native `loop` reverses
smoothly with no seeking. A 1280px file serves viewports up to 960px and a 1920px file the rest.
The still image shows first, under reduced motion and with Save-Data; the video fades in once
it is playing. Rebuild the files from a new source clip with ffmpeg:

```sh
ffmpeg -i source.mp4 -an -filter_complex "[0:v]split[a][b];[b]reverse,trim=start_frame=1,setpts=PTS-STARTPTS[r];[r]trim=end_frame=<frames-2>,setpts=PTS-STARTPTS[rr];[a][rr]concat=n=2:v=1:a=0,format=yuv420p" -c:v libx264 -preset slow -crf 26 -movflags +faststart waitlist-1080.mp4
```

## Verification

Run TypeScript and build checks. The browser smoke suite covers desktop and a reduced-motion
phone: landing playback and waitlist states, sign up with a username and password and its
cookie flags, sign in with a password (username or address) and with an emailed code, wrong
codes and passwords, a taken username, a code for an address without an account, rate limits,
delivery failure, cross-site refusal, sign out, the status page, and
the terminal (chart, live updates, interval and market changes, cited assistant replies, the
declined signal request and the terminal routes' validation). No wallet library is selected.
