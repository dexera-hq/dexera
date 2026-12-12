# Frontend

Owner: Dexera maintainers | Reviewed: 2026-12-11

Use Next App Router and server components by default; put interaction in small client components.
Keep Rust-owned behavior behind the shared API client. Route handlers validate shape and origin,
bound requests and translate safe transport failures without exposing upstream internals.
In production the app runs on a Cloudflare Worker through OpenNext; see
[deployment](deployment.md). Use only Node APIs that OpenNext supports on Workers.

Follow the [import map](../../ARCHITECTURE.md). Do not add a second state/router/UI system for
an isolated feature. Choose state tooling when the first real interaction shows a need.

Values the contract defines come from `@dexera/api-client`: its types (`InstrumentId`, `AlertId`,
`NotificationId`, the notification variants) and its enums, which a select's string is checked
against with `isOneOf` rather than a hand-written guard. Labels for an enum are a
`satisfies Record<Enum, string>` map, so a new value fails to compile until it reads. Shared
formatting and arithmetic live once in `lib/` (`time.ts`, `text.ts`, `scale.ts`, `records.ts`,
`market-format.ts`); a feature adds its own only for what is specific to it.

## Routes

| Route                                                                        | Purpose                                                                                                                                                                                                                            |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/`                                                                          | Waitlist landing page, or the dashboard when a session cookie is present                                                                                                                                                           |
| `/login`                                                                     | Sign in with an emailed code or a password, or reset a forgotten password. `?next=` returns to a dashboard page                                                                                                                    |
| `/signup`                                                                    | Sign up: username, email and password, then a code. Both redirect a signed-in visitor (ADR 0025)                                                                                                                                   |
| `/sign-in`                                                                   | Permanent redirect to `/login`                                                                                                                                                                                                     |
| `/status`                                                                    | API readiness check through the web proxy                                                                                                                                                                                          |
| `POST /api/auth/code`                                                        | Sends a code to sign in, to confirm a sign up (checks the username) or to reset a password                                                                                                                                         |
| `POST /api/auth/reset`                                                       | Resets a forgotten password with a code, ends every other session and signs in                                                                                                                                                     |
| `POST /api/auth/registration`                                                | Signs up with the code, a username and a password. Sets the cookie                                                                                                                                                                 |
| `POST /api/auth/password`                                                    | Signs in with a username or address and the password. Sets the cookie                                                                                                                                                              |
| `POST, DELETE /api/auth/session`                                             | Signs in with a code and sets the session cookie, or signs out                                                                                                                                                                     |
| `GET /api/auth/expired`                                                      | Clears a session cookie the API refuses, then opens sign in saying why                                                                                                                                                             |
| `PUT, DELETE /api/account/avatar`                                            | Set or remove the account's profile picture                                                                                                                                                                                        |
| `PUT /api/account/username`                                                  | Changes the account's username                                                                                                                                                                                                     |
| `PUT /api/account/password`                                                  | Sets or changes the password with a proof. Replaces the cookie, as every other session ends                                                                                                                                        |
| `POST /api/account/password/code`                                            | Emails the account's own address a code that proves a password change                                                                                                                                                              |
| `GET /api/avatars/[avatar]`                                                  | A profile picture, with the API's type and headers                                                                                                                                                                                 |
| `GET /api/health`                                                            | API readiness (`/readyz`)                                                                                                                                                                                                          |
| `/dashboard`                                                                 | Redirects to the first dashboard section, the terminal                                                                                                                                                                             |
| `/dashboard/terminal`                                                        | Trading terminal: chart and tool panel (`?instrument&interval`)                                                                                                                                                                    |
| `/dashboard/portfolio`                                                       | The connected wallets' equity, performance, positions and trades. Locally a labelled demo                                                                                                                                          |
| `/dashboard/intelligence`                                                    | An overview of movable module cards, then news, outlook, positioning, funding, seasonality and the economic calendar. `?view=` and `?market=` in the address, the layout in `localStorage`, other choices in `dexera_intelligence` |
| `/dashboard/moderation`                                                      | Reports, people, staff and the log of chat. 404 for members                                                                                                                                                                        |
| `/dashboard/settings`                                                        | The person's name, picture and password, the control center's preferences and the people they blocked                                                                                                                              |
| `GET /api/market/instruments`                                                | Instrument catalog (all market routes need the session cookie)                                                                                                                                                                     |
| `GET /api/market/candles`                                                    | Candle history, validated query                                                                                                                                                                                                    |
| `GET /api/market/logos/[instrument]`                                         | A market's logo (SVG) when the app carries none, cached for a day                                                                                                                                                                  |
| `GET /api/market/stream`                                                     | Live updates. The API's event stream passed through                                                                                                                                                                                |
| `POST /api/assistant`                                                        | Streamed assistant reply for the session cookie's account                                                                                                                                                                          |
| `GET, POST /api/chat/rooms`                                                  | Room directory, or create a room                                                                                                                                                                                                   |
| `DELETE /api/chat/rooms/[room]`                                              | Deletes a room the person created                                                                                                                                                                                                  |
| `POST /api/chat/memberships`                                                 | Join a room by name and password                                                                                                                                                                                                   |
| `GET, POST /api/chat/rooms/[room]/messages`                                  | A page of messages, or post one                                                                                                                                                                                                    |
| `PATCH, DELETE /api/chat/rooms/[room]/messages/[message]`                    | Edit or delete the person's own message                                                                                                                                                                                            |
| `PUT, DELETE /api/chat/rooms/[room]/messages/[message]/reactions/[reaction]` | Add or remove a reaction                                                                                                                                                                                                           |
| `PUT, DELETE /api/chat/rooms/[room]/typing`                                  | Show the person typing, or stop                                                                                                                                                                                                    |
| `GET /api/chat/rooms/[room]/stream`                                          | Changes and typing. The API's event stream passed through                                                                                                                                                                          |
| `PUT, DELETE /api/chat/rooms/[room]/membership`                              | Come back to a room, or leave it                                                                                                                                                                                                   |
| `GET /api/chat/rooms/[room]/people`                                          | Its people, and what the person may do to each                                                                                                                                                                                     |
| `GET, POST /api/chat/rooms/[room]/people/[person]`                           | One of them, or act on them                                                                                                                                                                                                        |
| `POST /api/chat/rooms/[room]/messages/[message]/removal`                     | Delete someone else's message                                                                                                                                                                                                      |
| `GET /api/chat/rooms/[room]/audit, /reports`                                 | What was done there, and open reports                                                                                                                                                                                              |
| `POST /api/chat/reports`                                                     | Report a message, person or room                                                                                                                                                                                                   |
| `GET /api/chat/blocks`, `PUT, DELETE /api/chat/blocks/[person]`              | Blocked people, block or unblock one                                                                                                                                                                                               |
| `GET, POST /api/moderation/*`                                                | Reports, people, staff and the log, for staff                                                                                                                                                                                      |
| `GET, POST /api/alerts`                                                      | The person's alerts, or create one                                                                                                                                                                                                 |
| `PUT, DELETE /api/alerts/[alert]`                                            | Edit (and restart) or delete an alert                                                                                                                                                                                              |
| `POST /api/alerts/[alert]/restart`                                           | Restart a triggered or expired alert                                                                                                                                                                                               |
| `POST /api/alerts/restart`                                                   | Restart the listed stopped alerts. Answers with every listed alert                                                                                                                                                                 |
| `POST /api/alerts/delete`                                                    | Delete the listed alerts                                                                                                                                                                                                           |
| `GET /api/alerts/changes`                                                    | A tab's check: the version, and when it moved the alerts and notifications after `after`                                                                                                                                           |
| `GET, PATCH /api/notifications`                                              | Notifications and unread counts by kind. Mark every one of the listed kinds                                                                                                                                                        |
| `GET, POST /api/wallets`                                                     | The person's wallets, or link the one that signed its message                                                                                                                                                                      |
| `POST /api/wallets/challenges`                                               | The message a wallet signs to prove its address                                                                                                                                                                                    |
| `PATCH, DELETE /api/wallets/[wallet]`                                        | Rename a wallet, or disconnect it with its data deleted                                                                                                                                                                            |
| `POST /api/wallets/[wallet]/sync`                                            | Reads one step of a wallet's records from the venue                                                                                                                                                                                |
| `POST /api/notifications/clear`                                              | Delete the read notifications of the listed kinds                                                                                                                                                                                  |
| `PATCH, DELETE /api/notifications/[notification]`                            | Mark one read or unread, or delete it                                                                                                                                                                                              |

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

## Limits

`webFetch` callers get short waits for free: everything but a POST waits out ten seconds. For the
rest, `components/cooldown` is the one pattern. `useCooldown` holds an action until its limit ends;
`CooldownNotice` says why, counts down out of assistive technology's earshot, and announces the end;
`failureReason` does it inside an `InlineEdit`. A form submits through
`components/submission` (`useSubmission`): once at a time, held by a limit, each failure by its
field. Anything that ends at a moment uses `lib/use-deadline`, never a timer of its own. Hold only the action that was refused, never clear
what was typed, and never offer a button that would be refused again. `failureMessage` says the wait
as text where nothing can tick, as in a toast. A control that can be toggled quickly sends only its
last state (`use-room.ts`, reactions); one with an exact limit counts ahead with `SlidingLimit`.

A limit's refusal is `rate_limited` with a wait (`isRateLimited`, `retryAfter` in
`lib/web-client.ts`). It is not `isRefused`: nothing was done, and it works later. Reads wait and go
again by themselves (`patiently`); streams pass the wait to `reconnectDelay`. A change is repeated
only when repeating it is harmless. Read numbers and words from `API_RATE_LIMITS`, never copy them. Every web
route reaches the API through `apiTransport`, which carries the visitor's address; a test holds them
to it ([ADR 0016](../decisions/0016-rate-limits.md)).

A new control that sends something debounces or coalesces it, disables itself while it runs, keeps
what the person typed when refused, says when it works again and re-enables by itself.

## Dashboard

Every dashboard section renders inside `features/dashboard`'s shell, mounted by
`app/dashboard/layout.tsx`. Wide screens get a sidebar (wordmark, section links, account) that
resizes and collapses to an icon rail with tooltips (see [Panes](#panes)). Phones get a top bar with the account and a navigation
drawer. The sections are Rare UI's `bounce-sidebar` in all three: a dot hops to the current one. The account uses Arc's `user-menu`; signing out returns to `/login`. Its menu opens
the notifications (with the unread count at the entry's end) and the control center ("Focus
on" during a Focus session, "Paused" while notifications are paused), each a panel beside the
account: to its right in the sidebar, below it in the phone top bar. The unread count also sits
on the account's picture; both counts hide during a Focus session and pop back when it ends.
The shell takes `wrapAccount` and `menuItems`, so `features/alerts` (`account-panels.tsx`)
wraps the account without the features importing each other.

Alerts run on every dashboard page: `AlertsProvider` (`features/alerts/alerts-provider.tsx`)
loads the person's alerts, notifications (alert triggers, delisted markets and chat mentions) and the market
catalog, then keeps them current by checking `/api/alerts/changes` (`lib/checks.ts`): every
15 seconds while the tab is visible, every minute while hidden, and at once on focus or when the tab
shows again. A check that finds the version unchanged reads only the session and the version; a moved one brings the alerts
and every new notification. The API's per-minute job evaluates the alerts with or without a tab
(ADR 0023); an alert past its expiration shows as expired from its own time after each check,
before the job writes it. A failed check backs off with jitter, except a refusal (a 4xx but 429),
which stops checking and says so. Each new notification is a
toast (Rare UI's `toast`, through `showToast`; an alert's shows its market's logo and, under its title, only the person's message,
when there is one; a delisting's shows the market's logo and which alert waits; a mention's shows the info icon) and the chime (`chime.ts`, two sine notes from Web
Audio at the alert volume), as `delivery` in `lib/controls.ts` decides: a kind turned off
shows nowhere (no toast, chime, count or notification center entry), a pause holds toasts and
the chime, a Focus session hides everything down to the counts until it ends, and deafening
silences the chime. The notifications panel is Arc's `notification-center` block, controlled by
the provider and anchored to the account: a trigger with the market's logo, what happened and
the message, a mention with its author's picture, the room and what they wrote, read and
dismissed for the account. Its toolbar marks all read, and in the All view also clears the read
ones; both act only on the kinds the person receives, so mentions turned off keep their state
until they are turned back on. There is no footer. The control center (`control-center.tsx`) rebuilds Arc's Pro control
center from its live demo, whose source is not public: tiles that toggle a setting, and
chevrons that grow a tile into its detail over the panel (shared motion layout ids; the panel
grows to the detail's height, the grid behind is inert, Escape, Close or the scrim shrink it
back and focus returns to the chevron). The Focus tile starts a trading Session of 90 minutes;
its detail picks what the session is for (Session, Backtest or Research, each with its usual
length) and the length on a dial (`session-dial.tsx`, 5 to 120 minutes, snapping to five),
applied on Start or Update. The Notifications tile pauses toasts and the chime, and its detail
chooses the kinds received (Alerts, Chat mentions, Delisted markets). The Streaming tile blurs private details
for screen sharing: the provider marks the document `data-streaming`, and `globals.css` blurs
anything marked `data-sensitive` (the account's email, alert messages, notification texts that
quote them or a chat; mark balances and other private figures the same way), while toasts
leave out alert messages and what a mention said. Below, the alert volume meter
(`level-meter.tsx`: a drag follows the pointer from where it was grabbed and gives way past
either end, a tap jumps, keys step), which plays the chime on release; its icon deafens, and
setting a volume undeafens. Status text and icons change with a short blur (`swap.tsx`). The
settings are the `dexera_controls` cookie (`lib/controls.ts`), read
on the server for the first render. Add a section by
creating `app/dashboard/<section>/page.tsx`, its path in `ROUTES` and an entry in
`features/dashboard/nav.ts`; `/dashboard` opens the first entry.

Settings (`/dashboard/settings`, opened from the account menu) are one page: the person, then
the preferences. Things are edited where they stand, with icons rather than labelled buttons. The
picture is one control with a pen on its edge (`portrait-editor.tsx`): it opens the file picker, or
a menu when there is a picture, and takes a dropped image. A change shows at once and rolls back if
it fails. `picture.ts` crops it to its centered square and re-encodes it within the API's limit. `use-picture.ts` holds the
change's state and `api.ts` the requests; the component only draws them.
The name is Arc's `inline-edit`; only Enter or the check renames, and a refused name is kept
behind Try again.
The password (`password-settings.tsx`, shown while `PASSWORDS_ENABLED`) is a row whose hint says
how the person signs in, with no badge, and whose pen opens
its form in place. A first one needs an emailed code; a change asks for the current password,
and "Forgot it? Use an email code" puts a code in its place, sent at once, with a way back, as the
API requires (ADR 0024). Only that block swaps, fading in place, and the new password and Save stay
where they are. The code uses `components/code-entry` and moves on to the new password once
whole; the new password is `components/new-password`, its
checks ticking off while typing, with a reveal toggle on every field. A refused code clears for
typing again and keeps the new password. A save says so in the row, turns the pen into a check,
shows a success toast and replaces the cookie, as every other session ends. A field's refusal stays
on the field; an outage, a limit or an unsent code shows once, in an error toast (Try again on a
save), never also as text under the form.

A save is told where it happened: the pen, or the name's, turns into a check, with the same words
for assistive technology. A toast in the dashboard's one stack (`showToast` from `components/toast`, its
`Toaster` rendered by `AlertsProvider`) shows only with something to do: Undo after removing the picture, Retry after a
failure. The password is the exception the owner asked for: its save also confirms in a success
toast, beside the check in the row. Give each a new id, as one reused while it closes closes with it. What is wrong with a field's value stays on the field. A session that ended
goes to sign in and back: every feature passes a failed request to `leaveIfSignedOut`
(`lib/login.ts`). Text for assistive technology only composes `components/visually-hidden`, and an
icon or word that swaps uses `components/swap`, which also honors reduced motion. The page waits for nothing but the account, which the dashboard
layout already has, so it has no skeleton; a picture that is still downloading gets `Avatar`'s. Preferences come from `features/alerts` (`notification-preferences.tsx`)
and read and write the same `controls` as the control center
([ADR 0014](../decisions/0014-account-settings.md)).

The content scroll container establishes a positioning context so absolute accessibility
labels stay inside it. Otherwise those invisible labels can expand the document below the
viewport-height desktop shell, creating a second scrollbar with an empty page below it.
Its outer wrapper uses `overflow: clip` on desktop so native anchors and keyboard focus cannot
scroll that wrapper as a second scrollport and move sticky page controls above the viewport.
The inner viewport owns desktop scrolling; the mobile document remains the scrollport.
The dashboard is signed-in only. Each page calls `requireAccount(<its path and query>)`, which
redirects a signed-out request to `/login?next=...` on the server. The layout cannot read the
URL, so for a request without a session it renders no page and `LoginRedirect` sends the browser
to sign in with the current URL. If a session ends while a page is open, the next request answers
401 and the page goes to sign in (`leaveIfSignedOut`) through `GET /api/auth/expired`, which
clears the cookie, returning afterwards. It leaves once (`leaveOnce`), however many requests find
the session ended, so no navigation cuts off another; an open chat stream
ends within 15 seconds and its reconnect does the same.

Redirects around the session follow [ADR 0025](../decisions/0025-session-redirects.md), with no
proxy or middleware: server components decide, from the pure rules in `lib/login.ts`. `/` checks
only that a session cookie is present and sends it to the dashboard, so the public page makes no
API request. `/login` and `/signup` check the session (`features/auth/auth-route.tsx`) and send a
valid one to `next` or the dashboard. A cookie the API refuses, found by those pages or the
dashboard, goes once through `GET /api/auth/expired`, which clears it and opens sign in. An API
that cannot answer never redirects, so
nothing loops. `safeNext` accepts only dashboard paths on this site; every redirect passes through
it. Signing out of the dashboard is a full navigation to `/login`; a failed sign out keeps the
session and says so in a toast with Try again.

Sign in and sign up (`features/auth`) are one client flow behind both pages, so switching keeps
what was typed and only rewrites the address. Wide screens put the photograph (a preloaded local
WebP behind a neutral veil) beside a single column; phones put a band of it above, with the
wordmark in a chip on it. Sign in chooses the email code or the password with Arc's
`segmented-control` (the password only while `PASSWORDS_ENABLED`); the address carries over
between them. "Forgot password?" under the password opens a reset in the same flow: an address
(carried over from the login when it is one), then the code and a new password together, after
which the person is signed in and every other session has ended. Each form's lede says what the
person gets, never how the form works. Sign up asks for a username, an address and a password (`components/new-password`,
Arc's `password-strength` with the API's length and advisory checks), then a code. The code step
(`components/code-entry`, shared with settings, over `lib/email-code`, the one home of the code's
length, its check and the `SentCode` kept of the API's answer) takes typing, paste and one-time-code autofill,
submits on the sixth digit, says how long the code lasts from the API's answer, and counts the
resend down on a ring that drains. A refused code clears for typing again; a limit holds only what
was refused, counts down, and keeps what was typed. A sign up refused at the code for its
username, address or password goes back to the details with the field focused. Success starts the
navigation at once and shows a short welcome (a drawn tick and Arc's `text-shimmer`) while the
dashboard loads, with nothing to press. Signing up with an address that already has an account
signs in to it with the same code (`register` in `features/auth/api.ts`), since a refused sign up
leaves the code unspent. Steps move with `step-motion.ts`; reduced motion fades only.

## Wallets

`features/wallets` connects and manages wallets, in settings. It asks a wallet for three things only
(`eth_requestAccounts`, `eth_chainId`, `personal_sign`), and a unit test fails if any other method
appears in the app. Never add one without a new decision
([ADR 0018](../decisions/0018-read-only-wallets.md)).

- `provider.ts` finds wallets (EIP-6963, then `window.ethereum`) and checks everything they say.
  Icons are inline images shown with `img`; two wallets with one id are both left out.
- `use-connect.ts` is the flow of connecting one: choose, allow the address, prove it, read its
  history. Leaving a step drops what the wallet answers later. `connect-dialog.tsx` shows its step with
  the parts in `connect-steps.tsx`; a linked wallet is a `LinkedCard` everywhere.
- `problems.ts` holds the codes a wallet refuses with, for reading them and for the wallets made here
  (WalletConnect, the demo wallet). `failures.ts` words what a wallet or the API refuses. Wallets say
  locked and not allowed with the same code, so they share one message.
- `use-wallets.ts` reads on step by step while the page is open, and goes on after the venue's budget
  is spent for the minute. Addresses are shown shortened and marked `data-sensitive`.
- Browser tests sign with keys made for each test (`tests/e2e/wallet.ts`, `@noble/curves` and
  `@noble/hashes`, development only).

## Panes

People resize two pairs of panes with Arc's `resizable-panels`, through `components/panes`: the
dashboard's sidebar beside every section, and the terminal's chart beside its tools. The sidebar
and the tools keep their width in px while the other pane takes the rest, so a larger window
widens the chart. `lib/panes.ts` holds every pane's name, limits and default, and their cookies
(`dexera_sidebar`, `dexera_tools`: `expanded` or `collapsed`, and the width). The server reads the
cookies, so the first paint has the layout; anything malformed is the default. A cookie is written
as soon as a resize has its destination. A window too small for the saved layout squeezes it through
CSS and gives it back.

- Collapsing has one mechanism, the group's: the sidebar's button calls its `toggle`, and
  `onCollapsedChange` switches the navigation to icons, during a drag too. The sidebar's rail stays
  usable (`keepContent`); the tools leave a 28px strip with the restore tab, beside the chart rather
  than over its price axis. Hidden content stays mounted and is inert, and it is moved out of view so
  that an IntersectionObserver inside it (the watchlist's price stream) sees it gone. Alerts run in the
  dashboard's provider, so they carry on.
- `usePane` and `flexiblePane` give a pane its props, and `Panes` takes only `PaneId`s. A new
  remembered pane is an entry in `PANES` and a cookie in `lib/preference-cookie.ts`, which every
  preference cookie is written through; the server reads them in `lib/server/preferences.ts`.
- Media queries in code come from `lib/use-media.ts`, and whether something can be seen from
  `useOnScreen` (`lib/use-on-screen.ts`), which a collapsed pane and a closed tab answer no to.
- A divider's grab area leans away from the chart (`--grab-before`, `--grab-after`), so the price
  axis and the toolbox keep their gestures.
- Phones (`PHONE_LAYOUT` in `lib/use-media.ts`) have no panes: `panes.module.css` shows the same
  elements in one column, so crossing the breakpoint remounts nothing.
- The chart redraws in the frame its size changes, from the same right edge at the same candle
  width.

## Watchlists

The terminal's Watchlist tab (`features/terminal/watchlist-panel.tsx`) and Favorites star use
`use-watchlists.ts` to load/save the authenticated account's document through `/api/watchlists`.
Lists contain up to 50 markets; there are at most 10 lists including Favorites. Create,
rename, confirmed delete, add/remove and selecting a row all use actual API state. Selecting
a row changes the existing chart. Favorites cannot be renamed/deleted; removed markets remain
removable even when the provider is unavailable. No private lists are kept in localStorage.

The panel is laid out as Alerts is: a toolbar over a list of rows, and a status line under it.
The toolbar holds the list selector (Arc's `dropdown-menu` as one choice, drawn as the market's
and the room's selectors in `selector.module.css`), Add market, which opens the market search,
and More actions: adding the chart's market, New list and, for a custom list, Rename and Delete.
Renaming turns the selector into Arc's `inline-edit`; the field opens once the menu has left, as
an open menu keeps focus. Creating and deleting use `components/form-dialog`, as the rooms do,
which also says why a save failed and reloads in place. A whole row opens its chart, the charted
market's row is marked (`aria-current`), and Remove waits for hover or focus with a mouse.
Removing by keyboard moves focus to the next row. Controls are the tool tabs' small size, and
44px on a touch screen.

Rows come from `components/rows`, which Alerts uses too: they rise in when a list opens, and one
that arrives or leaves opens or closes its height, so the others slide. With reduced motion they
only fade. Switching lists cross-fades and rolls the selector's name. Prices are plain text and
never animate. A row is as tall while its price loads as after. A module that overrides a shared
row's style doubles its class, as the shared stylesheet can load later in a production build.

The star (`favorite-market.tsx`) fills at once and goes back if the save fails. A failed save is
told once, where it can be seen: above the list when the panel is on screen, otherwise in a toast
with Reload. The header never grows for it, so the chart stays still.

Saves are serialized in the browser and conditional on a server revision. A conflict or an
uncertain failed save keeps the last snapshot and requires Reload before another edit. A
late initial/focus read cannot overwrite a saved revision. Focusing the window reloads lists;
reload and signing in on another browser also read the saved state.

`use-watchlist-prices.ts` follows `/api/watchlists/stream?list=…` (`lib/live-stream.ts`), which
sends prices every five seconds, while the panel intersects the viewport and the document is
visible. Its list changing opens another stream. A stream that ends, or is silent for 20 seconds,
opens again; after a failure it is asked for within five seconds, and a limit's short wait is sat
out without a notice. Prices and signed 24-hour changes use shared market formatting. An edit keeps the prices
already shown until the new batch arrives. The status line says when prices are delayed, missing
or simulated, and nothing when they are current; a missing price is a dash. Changing quotes never writes the watchlist document.

The Next routes only handle session/origin checks, bounded JSON and contract validation. Rust
owns document validation, limits, market membership, revision checks and price reads.

## Portfolio

`/dashboard/portfolio` composes `features/portfolio` in the existing authenticated shell.
Its generated API client reads authenticated Rust snapshots through the minimal `/api/portfolio`
proxy. `app/dashboard/portfolio/portfolio-with-wallets.tsx` composes it with `features/wallets`,
which supplies the wallet filter, Refresh, notices and empty states (`portfolio-wallets.tsx`) and
reads a wallet again when it is five minutes old and the page is visible (`use-refresh.ts`). The
portfolio is read again after each step. `coverage.ts` words what the figures rest on, and unknown
values show as unavailable, never as zero. The accounting and UI conventions are described in
[Portfolio](../product/portfolio.md). `use-portfolio.ts` debounces search by 250 ms, aborts
obsolete requests and applies each snapshot atomically.
It retains the last snapshot after a failure, offers Retry and redirects expired sessions
to login. Chart controls, filters and the drawer survive updates. `model.ts` only maps decimal
strings to safe display units and formats dates; financial calculations stay in Rust.
Arc's line chart and sortable tables provide responsive, keyboard-accessible data views.
`portfolio-toolbar.tsx` keeps the shared period, actual snapshot range/time, connection status
and in-page section navigation sticky in both the desktop scroll viewport and mobile document.
A ResizeObserver measures its height for anchor offsets, including wrapped controls and retry
states; section links keep the charts mounted. Performance precedes current positions/exposure,
then grouped trading analysis and history. History filters have an explicit local scope, and
asset drill-down scrolls and focuses history below the toolbar. Duplicate overview cards and
sparklines remain removed. `performance-chart.tsx` selects equity, P&L, cumulative realized P&L or
drawdown (its `METRICS`) through four interactive Radix value tabs with a sliding underline, composing
Arc's counter and line chart. The six period, unit, sort, scale and trade-filter selectors use Arc's
segmented-control. `view-controls.module.css` restores its native 1.125rem control radius, 36px button
height and neutral dark surface tokens through scoped overrides; other Portfolio controls retain
their own dimensions and theme. `equity-change.tsx` composes Arc counters and segmented control with a
responsive opening/closing equity bridge, mouse preview, roving selection and animated contributors.
`equity-movements.ts` names each movement and contribution once and defines display geometry; Rust
reconciles them.
`asset-performance.tsx` composes Arc controls and line charts for up to eight server-selected
assets. `asset-performance-data.ts` computes only chart domains. `trade-analytics.tsx` renders
the API's closed-trade statistics with a feature-owned responsive layout around the existing
Arc donut and counters; `exposure.tsx` retains the pair-to-long/short sunburst. Loading, empty and unavailable states
reuse Arc; browser tests cover both reference API responses and the local Rust Worker.

## Intelligence

`/dashboard/intelligence` composes `features/intelligence` ([ADR 0019](../decisions/0019-news-ingestion.md)).
The page shows one day in the reader's time zone, picked with one control (arrows step a day,
the day's name opens a calendar of the 90 days kept with Today, Yesterday and A week ago above it,
and a back-to-today icon leads the control, dimmed on today so the control never changes width and
the header never rewraps as the day moves). It opens on today and refreshes today every
five minutes.

The page is sections: Overview, then a full view per module (News, Outlook, Positioning, Funding,
Seasonality, Calendar). On a page at least 84rem wide they are Rare UI's `bounce-sidebar` as a rail
beside the content, otherwise a strip of links above it that scrolls sideways, fades at the edge it
can scroll toward and keeps the current one in view (`section-nav.tsx`). Both are links with
`aria-current="page"` that do not prefetch: a click changes the address in place, and a prefetch
of each would be a server render with a session check for nothing. The section and one market followed by every module live in the address
(`?view=funding&market=ETH-PERP`, `sections.ts`): a click pushes history for a new section and
replaces it for a new market, so back returns to the last section and a link opens the same place.
The market menu in the header (`MarketFocus`, single select, "All markets" first) is the only market
filter on the page. Following a market narrows the news, shows its outlook's detail in place of the
cards, its positioning when its futures are tracked, its funding and seasons, and the calendar's
events that usually move it (`moving` in `calendar.tsx`). Without one, Funding and Seasonality show
the first tracked market (`DEFAULT_MARKET` in `lib/intelligence-view.ts`).

The overview (`overview.tsx`, [ADR 0027](../decisions/0027-intelligence-layout.md)) is a grid of
cards, four columns on a wide content column, two on a medium one and one on a phone, with rows of
one height and dense packing. Each card's heading links to its full view and its body
(`modules.tsx`) shows as many whole rows as fit (`FitList`). Each card's skeleton is its own rows
(`RowsSample` with that card's row, in its columns), so bars sit where its words will. With a mouse, the card's header drags
it (dnd-kit, the grid reflowing live under a lifted copy) and its corner resizes it: the card
follows the pointer freely, stretching a little past its smallest and largest size, while a dashed
outline shows which of four sizes (small, wide, tall, large) it snaps to and the other cards make
room. On release it settles into that size, and Escape cancels. A drag handle stands in for the
header on the keyboard (Space, arrows, Space, announced in a live region), and arrow keys on the
corner change the size. Every change glides: `use-flip.ts` measures the cards before a change and
animates each from its old place and size to its new one, picking up mid glide. Each card's menu,
with icons, opens, hides and resets the layout. On a touch screen, where there is no drag, it also
moves the card up or down and makes it wider, narrower, taller or shorter. While a module is
hidden, the last card is an empty cell with a plus and the hidden modules' marks, opening a menu
that adds one back, last, or resets the layout. Focus follows a module hidden or added. Motion is
off under reduced motion.
The layout is `layout-model.ts`'s (reducer, validation and versioned migrations, and the size
helpers every card, menu and grip share: `resized`, `toggled`, `isWide`, `isTall`) and
`use-layout.ts` keeps it in `localStorage`. `grid.ts` reads the grid's tracks for the grip and for
`FitList`, and `isPlainClick` (`lib/plain-click.ts`) decides which link clicks the page handles in
place. The grid stays invisible until it is read, so cards
never jump.

News shows the day's stories or its topics (Arc's `segmented-control`). Stories are one card with
the day's heading, a topic menu picking any number, with the day's counts and shares, and the
stories. The chosen one sits beside them or, below 960px, in a bottom sheet. `j`, `k` and the
arrows move, `o` opens the story, and rows show their topics and markets or a headline a line,
picked by an `IconToggle` (`icon-toggle.tsx`): Arc's small `toggle-group` with an icon and a
tooltip per choice, which the calendar's Table or Month and a release's Chart or Table use too.
Topics are four stat tiles, then a topic by hour heatmap in one hue with the hour totals under it
and a line at now. The cell under the pointer reads out, and a row shows its stories. Outlook is a
card per tracked market, busiest first, with how its stories lean and a column per hour that reads
out under the pointer. Quiet markets get the same card, inert, a switch hides them, and only the
rows near the view are drawn. Feed rows start as headlines only, a line each. The news view, topics,
row style, quiet switch and futures picked live in the `dexera_intelligence` cookie
(`lib/intelligence-view.ts`), read on the server so the first render matches. The day is not kept. Sources are not named on the page. Headlines and Dexera's reading render as text. The only
link out is the story's checked URL, on its headline. Impact is labelled as Dexera's reading, and
each market links into the terminal. The `/api/intelligence/*` handlers check the query's shape and pass
the API's answers through, and a 503 reads `news_unavailable`. Every one is built with
`intelligenceRoute` (`lib/server/intelligence-route.ts`): a parse of the request's shape, then the
API client's read for the session, with the outage in the words of its domain, `news` or `context`.

Four sections carry the market context of [ADR 0020](../decisions/0020-market-context-sources.md),
and the day control applies to every section. Only Calendar lets it look ahead, up to a year, and
the others hold today when a later day was picked there. Positioning (`positioning.tsx`) lists every
futures market by group with a percentile track, its crowding and a net line, beside the chosen
market's detail: the speculators' net, the week's change, its place in three years and open
interest, then each trader group's net over three years. On a past day it reads the reports
released by its end (`as_of_ms`). Switching market keeps the last detail on screen, dimmed, until
the next one arrives (`useFetched` with a key), so the page does not jump. Seasonality
(`seasonality.tsx`) follows the page's market and shows the day's month and weekday on average, the next four
weeks on today, this year against the typical one with the day's week marked, bars by month,
weekday and UTC hour, then volatility and the year's range. A market not computed yet says so.
Calendar (`calendar.tsx`) counts down to the next three major events, lays the month out as a
board of six weeks (events as chips in their kind's color, two at most with the last counting the
rest so every day is one height, dots on a phone, arrow keys move the day) and shows the chosen day's events on a rail beside it, or the next event when the day is
empty. Its table view lists the picked day or the whole week around it, chosen on a week strip
(`calendar-range.tsx`), one 36px rail like the filter row: the week button and seven one-line days
share one highlight that stretches over the week or shrinks onto a day. Each day shows its count and
a load line on its bottom edge, as long as its share of the week's busiest day and red when it holds
high-impact events. On a phone the week's controls sit over the days and weekdays shorten to a letter. Picking a day
keeps the calendar mounted (the page keys its day view on the news day everywhere but Calendar, and
the table already holds the week), and the listing is at least a screen tall so a quiet day never
shortens the page under the controls. The table always
loads the whole week, so the strip can count and a day opens without a request. The filters
(`calendar-filters.tsx`) share one row with search: impact levels are an Arc `toggle-group` strip,
economies and topics are checkbox pickers whose trigger shows the first three picked flags then a
count. Picking every item is the same as no filter, through "Select all" rather than a separate
"All" option, and the last picked item cannot be cleared. A reset icon appears beside the filters,
and an empty table offers to reset them, once they differ from how the calendar opens
(`calendarFiltered`, which compares the lists as sets against `DEFAULT_CALENDAR`). Table or Month is
an `IconToggle` at the row's end, and on a narrow container search, reset and the view icons take
their own row above the filters. The calendar's view and filters are one typed `CalendarPrefs`
(`lib/intelligence-view.ts`), nested in the Intelligence view and changed by a patch
(`patchIntelligenceView`). `calendar-model.ts` holds what every calendar view reads alike: the
request (`calendarRequest`), events by day (`eventsByDay`, `eventsOn`), a release's or past print's
figures written out once (`printText`, with the revised previous figure and the one it replaced),
the region and its crypto stand-in, and `narrow` for the market followed and the search.
`calendar-parts.tsx` draws the pieces the table, the day's rail and the dialog share: impact bars,
topic icons, an event's badges and the markets it usually moves. An event's dialog (`calendar-detail.tsx`) puts the figures and past releases
beside the facts, guide, moved markets and Ask Era, one column on a phone. Both columns end
together: the chart or table grows into whatever height the side column sets (at least 19rem, the
chart drawn in its own pixels so dots stay round) and Ask Era sits at the foot of the side. Past
releases switch between chart and table with an `IconToggle`, and while they load the skeleton
keeps the chart's own header and a dot per release, so nothing moves when they arrive. Ask Era is a
panel, not a button: the avatar, two or three questions that fit the event (`eraQuestions` in
`calendar-guide.ts`, different before and after the release) and a field for one's own question.
Any of them opens the terminal with the question leading the event's context. The countdown,
the table and the board wait through `Loading` with samples on their own classes (`CountdownSample`,
`TableSample`, `BoardSample`), and the week strip's counts are `LoadingValue`s until that week's
events are in, never another week's zeros. On Outlook, cards stay small: lean, hours and the outlook's direction. A card opens a dialog
(`market-detail.tsx`) led by the lean and its conviction (`Conviction` from `lean.tsx`, the same bars as the chip's card), then a row per
signal (news, positioning, the month, volatility) with a small picture, its word in the color it
pulls and a way on to News, Positioning or Seasonality, and the next event as a ticket that
opens its day in Calendar. Each card carries the outlook's lean as a chip ("Leans up", "Leans
down", "Mixed", "No lean"; `lean.tsx`) whose hover card, opened by hover, focus or a tap, shows the score, the factors as a tug
of war between up and down, each factor with its weight, and the conviction. The lean's words, the factors' order and conviction's bars are `lean-model.ts`'s,
and where a lean begins and a factor's heaviest weight come from `API_LIMITS` (`outlook_lean_score`,
`outlook_max_weight`). The chip is the only
thing at the card's foot. The dialog adds a funding signal. The lean is factual copy, never advice, and
nothing on the page wires it to an order (ADR 0020). Funding (`funding.tsx`) lists the markets
where longs and where shorts pay most, with a percentile track, the annualized rate and 30 days
of daily means, beside the chosen market's figures (latest, 7 and 30 day means, its place in 90
days with the extremes, divergence from price), its percentile and its rates over a span picked on a strip of the whole history (`span-brush.tsx`).
The words, the windows (`API_LIMITS.funding_windows_days`) and the chart's bucketing are
`funding-model.ts`'s. Positioning and Funding draw one board (`context-board.tsx`): `BoardSplit`,
`BoardList` of titled groups, `BoardRow`, `DetailHead`, `PercentileScale` and `BoardSample`, the
skeleton built from the same classes. A market not read yet says so, and a
late one gets the badge. The calendar names each bank's decision (`eventLabel`), says "About" before
a time the bank does not set, and shows a badge when some dates are missing. Its parts settle in one after another as it opens, and what a pick
swaps in place (the story beside the feed, the day's events, a futures market's name and figures)
settles in the same way. A day without an outlook shows its news by hour instead. A failed outlook leaves the news cards as they are. The futures
picked live in the same cookie. Labels, short labels and badge tones
are `satisfies Record<Enum, …>` maps in `context-labels.ts`, derived figures (the crowded side,
the history positioning is weighed against, from `API_LIMITS.positioning_history_weeks`, and each
market's outlook) in `context-model.ts`. `stat.tsx` draws the figures heading Positioning,
Seasonality and Topics (`Stats` and `Stat`, with `StatsSample` for their skeleton), and
`context-charts.tsx` has one `Track` for every figure from 0 to 100 (a percentile, a gauge in the
market's detail, the year's range). Stale positioning and statistics get a badge. The handlers'
503 is `context_unavailable`, and `tests/e2e/intelligence-context.spec.ts` covers the sections, an
outage and phone widths, opening the page with `openIntelligence`, and
`tests/e2e/intelligence-layout.spec.ts` the overview: moving by keyboard and pointer, resizing by
corner and arrow keys, hiding and adding back, reset, a corrupt stored layout, the market in the address and a
phone.

The sections, their tools and the feed's heading render at once, before the reader's day is known.
Only the stories wait, behind samples with each view's layout: the feed keeps the story's column
while it loads, the topic map has a row per topic, and market cards keep their logo and axis. A
day with nothing in it says so in the middle of the feed's card, or of a surface filling the room
under the Outlook and Topics tools. `tests/e2e/loading.spec.ts` covers slow, fast and failing news.

Each concern has one home in `features/intelligence`. `day.ts` owns the day's span, every name
the page gives a date (near days, short and long dates, month and weekday names, statistics
weeks) and the hour buckets (their times, which are still ahead, and which one a pointer is over),
and the grids take as many columns as the day has buckets, 23 to 25 when the clocks change.
`labels.ts` owns the words, story counts and `Side`, the up or down a figure points (`sideOf`),
which both colors and names a story balance, a net position or a return. Signed figures, counts,
ordinals and a value's place in a range are `lib/market-format.ts`'s, the time left until a moment
`lib/time.ts`'s. Each kind of event's color (`--kind`), the lean colors and the neutral series
after the fourth (`--series-neutral`) are set once in `palette.module.css`, which the page, a
market's dialog and a lean's card compose, since both open outside the page. `rank.ts` orders markets and topics, `empty.tsx` holds every empty
state and its copy, and `hour-axis.tsx` the axis under each chart and its skeleton words.

## Replay chart

The terminal and replay share `components/chart/interval-control.tsx` and the interval list in `lib/chart-interval.ts`. The replay keeps the chart mounted so switching interval preserves studies and drawings. A width change resets the chart viewport and price scale. The canvas reserves room for the measured historical legend.

`features/replay/use-replay-chart.ts` caches only the starting chart context for each loaded scale in the current replay. Interval changes cancel older chart requests independently of playback. The hook ignores the returned opening position and clock. `bars.ts` rebuilds the selected UTC series from that context and the currently revealed minutes on each step. See [manual replay](../product/manual-market-replay.md#chart-intervals).

## Trading terminal

`features/terminal` composes the page: the chart column, with a header over the chart, beside a
full-height tabbed tool panel (`side-panel.tsx`). The header's bar matches `--terminal-bar`: the
market button, interval control, a warning badge while the stream reconnects or for a delisted
market, and the last price with its 24 hour change. Under it, `MarketStats` lists the market's
statistics in groups a hairline apart: on a perpetual, mark and oracle, then funding (the rate for
one hour and a clock ring that empties until the payment, ticking each second on its own), open
interest and maximum leverage; on every market, the 24 hour range (low, a track with the price's
place, high) and volume. Each label is a button whose tooltip, opened by a tap too, says what it
means: who pays funding and what it comes to a year, or how far the mark sits from the oracle.
Funding and the range stay neutral: who pays is said in words, not by a gain or loss color. The
row never wraps: a column narrower than 48rem drops oracle and maximum leverage (the mark's
tooltip still gives the oracle), under 40rem the mark, and on a phone (under 32rem) a perpetual's
range, leaving funding with its clock, open interest and volume, or a spot market's range and
volume. Its height never changes as values arrive, and the tool panel under the chart stays in
view, where the watchlist only reads prices while it is on screen. Each tab
is one component; panels stay mounted so switching keeps their state. The first tab is the
assistant chat; the second, Chat, is chat between people; the third, Alerts, comes from
`features/alerts` through the terminal's `tools` prop
(`app/dashboard/terminal/terminal-with-tools.tsx`), which gives a tab the chart's market and a
reader of its live price. Add a terminal tab by appending to the `tabs` list in `terminal.tsx`,
or another feature's through `tools`.

The catalog travels as one `MarketCatalog` (listed and delisted markets); look markets up with
`findMarket` and `isDelisted` from `lib/market-format.ts` rather than searching either list.
The market search lists the catalog's `delisted` markets last, in a "Delisted, history only"
group. Charting one loads its stored history and opens no stream (`useMarket` with `live`
false), so it has no ticker; the header's only warning is a "Delisted" badge whose tooltip
explains that the chart is stored history, with no live prices or alert triggers. The Alerts
tab's "New alert" buttons are off on a delisted market, and so are Restart, Edit and Copy on an
alert whose market is delisted (Delete stays, and Restart all leaves those alerts out). Each
needs a live price the API can't read, so the buttons stay focusable and their tooltips say why
instead of letting the request fail.

- `lib/focus.ts`: `focusFell` tells whether focus has fallen to the page as the control holding
  it left, and `focusOnClose` returns focus as a layer without a trigger closes (the room
  search, the room forms, the drawing toolbar's panel, a message's reaction picker), unless focus
  has moved on already.
- `lib/shortcut.ts` holds the app's shortcuts: their keys (`SEARCH_KEY`, `UNDO_KEY`), the test
  for a press (`isShortcut`, Cmd or Ctrl with the key) and their hint with the platform's
  modifier (`useShortcut`, ⌘ on Apple devices and Ctrl elsewhere), for the market button and the
  chart's Undo tip. Search fields show no shortcut hint.
- `components/command-dialog` is a search as a dialog's whole content: Arc's `command-palette`,
  focused on open, inside a `flush` Arc `dialog` that is its surface, so the palette drops its
  own frame. Escape with a query clears it before closing, and a pick leaves the results as they
  were while the dialog fades out (the caller closes it from `onSelect`). The market, room and
  indicator searches use it and set its sizing hooks (`--command-dialog-width` and the
  palette's own); the market search also sizes the asset name in its rows.
- The market button shows the asset's logo and a Cmd K (Ctrl K) hint, and opens the market
  search (`components/market-search`, a `CommandDialog`) filtered by type with Rare UI's
  `gooey-nav` as a radio group, through `instrument-picker.tsx`; the shortcut opens it anywhere
  on the page unless a modal is open (`aria-modal`, which Arc's dialogs and drawers set, and its
  own search takes the shortcut); a popover or a modal on its way out does not stop it. The alert form
  opens the same search. Asset logos (`components/market-logo`) are static SVGs in `public/assets/markets/`, else the venue's through
  our server, else the symbol's first letters, in a circle of fixed size ([ADR 0015](../decisions/0015-market-logos.md)).
  Pass `MarketLogo` the market's id, never its ticker. A logo is asked for shortly before it scrolls into view, a slow one shows a skeleton, and letters mean it is missing, has failed or did not come in ten seconds. Prices roll with Rare UI's `animated-counter`; the tool panel's tabs
  are `gooey-nav` with tab semantics.
- The market header and the tool tabs share one bar height (`--terminal-bar`), and every
  control in those bars is `--control-height-sm` tall, so they line up across the columns.

- `use-market.ts` loads 300 candles, then streams updates. Live ticks go to the chart through
  its imperative `update` (both apply a bar with `upsertBar` from the chart's `math.ts`), and the
  ticker through a `ValueStore` (`lib/value-store.ts`, which the chart's legend uses too) that only
  the header's quote reads (`useStoreValue`), so a tick re-renders neither the page nor the panel. History pages load
  as the view nears the oldest candle. When a stream's first event shows that a candle closed
  unseen (before the stream opened, or while disconnected), recent candles are refetched; if
  they do not reach the stored ones, the history reloads instead of drawing a hole. The
  stream is followed by `followStream` (`lib/live-stream.ts`), as the rooms', alerts' and
  portfolio's are: one that worked opens again at once, without a timer, and nothing shows as
  lost; one that failed, or ended without an event, waits with jittered backoff; a refusal or an
  ended session stops it.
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
  keep a still frame. Above each reply, Rare UI's `ai-status` names what Era is doing:
  thinking, researching (with the running tool's label and icon), writing, then how it ended:
  "Answered in 6s", declined to give a trade signal (the API's `declined` event), stopped,
  paused by a limit, or couldn't answer. Only the latest reply's status is a live region.
  Reasoning (AI Elements `reasoning`) collapses once it answers. The evidence is Rare UI's
  `web-search`: a pill whose ring fills as tools finish, open with loading cards while Era
  works and folded to "Checked N sources" once it answers, with a card per cited source. Each
  `[n]` is a `web-search` citation chip whose preview opens on hover, keyboard focus or a tap.
  The answer is Rare UI's `streaming-response`, which reveals words as they arrive and renders
  the reply's light markdown as React elements, never as HTML, with links reduced to their
  text. Under it sit the reply's time, Copy answer and Ask again. Suggested questions scroll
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
- Moderation asks one thing at a time, in a dialog whose steps slide forward and back (`components/steps`):
  its height follows, focus moves into the step that came, and what was typed stays on the way back. A
  step that leads on is a row; nothing that gives power or deletes looks like a tab. Copy says only what the
  title and button do not, and only timing out, removing, banning and suspending ask for a reason.
- A person's profile (`room-person.tsx`), opened from their picture, a message's menu or the people list,
  leads to where they stand, giving them the room, blocking and reporting, offered only as the
  server said (`RoomPerson.actions`). Where they stand is a dial (`roomStops`): taking part, the timeouts,
  removed, banned. The last part of each is a commit panel (`components/moderation/commit.tsx`). A
  moderator is made or unmade from the profile in one press. What shuts someone out, gives the room away
  or deletes it is held, with Arc's `hold-to-confirm`; the rest is pressed. What can be undone offers it
  in a toast.
- Reporting (`room-report.tsx`) goes from the reason to a note to a confirmation that offers to block. An owner
  who leaves (`room-leaving.tsx`) gives the room to someone or deletes it first. `room-steps.tsx` holds the
  path. A `standing` event updates the room's rights, `reported` a message's marker: who moderates it sees
  the message tinted, its bin and its author's profile under it, and a count beside the room's menu. What
  someone blocked wrote is folded into a line with Show. See [moderation](moderation.md).
- What moderation's screens share has one place each, in `components/moderation`: `standing.ts` (the
  stops of both dials and the requests they send), `roles.ts`, `audit.ts` and `reason.tsx` (one
  table per contract enum, so a new variant does not compile until it is named), `person.tsx` and
  `log-list.tsx`. `useOutcome` says what became of something done at once, with Undo; `useOpened`
  holds the dialog that is open; `SubmissionNotice` says why a form did not go through. What more
  than one feature asks of chat is in `lib/chat-api.ts`. What someone may do always comes from the
  API (`actions`, `may_become`, `may_suspend`, `may_delete`); no screen works it out.
- Moderation (`features/moderation`) is a section only staff have (`navItems`); its page answers 404 to
  members and the API checks every request again. Chat is its first area: reports, people and the log.
- Chat (`rooms-chat.tsx`) has a room switcher at its top, drawn as the market selector is (`selector.module.css`), that
  names the open room and opens the room search (`room-search.tsx`): a `CommandDialog`
  like the market search, listing the person's private rooms and then public rooms, filtered by name; private rooms of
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
  offers Try again. One rule covers sending and editing: `cleanText` (`lib/text.ts`) trims the
  text as the API stores it, and `messageError` in `rooms.ts` refuses an empty or too-long message, counting
  code points as the API does. Alert messages go through the same `cleanText` and `overLimit`. A message too long to send stays in the composer, with why,
  rather than being cut. Deleting asks in place: the bin opens a confirm and a cancel; a message already
  deleted from another tab counts as deleted (`useRoom`'s `remove`), and focus in the deleted
  message goes to the composer. So does focus on a Try again or Dismiss above the composer; taking
  back the only reaction of its kind hands focus to its message, and the last page of earlier
  messages to the oldest message. While keyboard focus is in a message, the pointer crossing others
  leaves its toolbar in place.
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
  [the chat plan](../plans/completed/chat-rooms.md). Names and pictures are not edited in the chat;
  a settings page will set them (the picture routes already exist).
- Alerts (`alerts-panel.tsx`) shows Running and Triggered (triggered once or expired) in an
  Arc segmented control with counts, beside two ghost icon buttons with tooltips: New alert, which starts on the chart's market at its live price, and the view's menu (Arc
  `dropdown-menu`, "More actions"):
  Delete all on Running; Restart all, Delete expired (when expired alerts sit beside triggered
  ones) and Delete all on Triggered. Deleting several asks first in a dialog that names how
  many, and deletes exactly those. Rows show the market's logo and name, the condition and level
  ("Crossing up 50,010.0"), a status line (Active in `--success`, then, after a muted dot, "Expiring soon"
  in `--warning` when it expires within a day, its underlined "soon" giving the time in a tooltip;
  Expired muted; a triggered row none, since its view says so) and the message. Hovering a row
  opens a card (Arc `hover-card`, to its left) with the instrument and status, the message, the
  frequency, the expiration, when it was created and last triggered, the value that triggered
  it and, for an every-time alert, how often. The row's icon buttons (Restart on a triggered or expired row, then Edit, Copy
  and delete, Rare UI's delete button) wait for hover or focus with a mouse and always show on
  touch; a restart in flight turns its arrows. The actions keep a slot of their resting width,
  so the delete button's confirmation opens over the text instead of wrapping it. Restarting an alert whose expiration passed opens the editor, which asks for a new one.
  Opening a view swaps its list at once and its rows rise in one after another (at most eight
  wait their turn); a row that arrives or leaves later opens or closes its height, so the rows
  around it slide instead of jumping, and the list and the empty state cross-fade. With reduced
  motion rows only fade. A tooltip hides when its button is pressed or opens a menu, popover or
  dialog, and stays hidden when focus comes back, until the next hover or Tab.
  The form (`alert-dialog.tsx`, Arc `dialog`, `select`, `segmented-control`, `input`,
  `date-picker`, `time-picker`) takes the market (a button that opens the market search), the
  value watched (a select), the condition, the level (`50.01k` reads as 50,010), once or every
  time, an expiration (a day, empty for never, and a time of day in 5 minute steps that waits for
  the day) and a message. The level's placeholder is the market's current value, read from the
  first update of its live stream; there is no hint under it, only Use current price for a price. Errors sit beside their field, refusals from the API
  included; saving an edit says "Save and restart" for a stopped alert. An empty view fills the panel
  with its message centered, as Chat's does, and a badge under the list says when the stream is
  reconnecting.
- Every event is validated in the browser with the contract's guards (`readEventStream`).
- The chart is `components/chart`, Dexera's own canvas chart
  ([ADR 0010](../decisions/0010-own-chart.md)); see Chart below. The terminal keeps its settings
  and each market's drawings in `localStorage` (`use-chart-preferences.ts`, key
  `dexera.chart.v1`), read after mount and parsed with the chart's validators: the newest 200
  drawings per market, and the 50 markets whose drawings changed last, on reading and on saving.
  A tab takes in what another saves (the `storage` event), so two open terminals do not write
  stale copies over each other. Saves wait for changes to settle (400 ms), so a color dragged
  through the picker writes once; a waiting save is written at once when the page is hidden or
  the chart leaves, and another tab's save arriving first wins over it.

Without a market data
provider (production today) the page shows an error with a retry.

## Chart

`components/chart` draws prices on two canvases through `ChartEngine` (`engine.ts`): the base
layer (grid, series, indicators, drawings, axes) and an overlay (live price line, its label with
the time left in the candle, crosshair, the line view's tick ripple). Each redraws only when
marked dirty, at most once per frame, and visits only visible bars; candles and histograms are
one path per color, drawn on the device pixel grid. A base frame builds each drawing's shape once,
for hovering and drawing both, and time ticks are kept per bar (`TickCache`) until the step or the
bars' times change, so a pan or fling reads the calendar only for the bars it brings in. `chart.tsx` renders the controls over it:
the toolbox (`toolbox.tsx`), the legend (`legend.tsx`), the clicked drawing's floating toolbar
(`drawing-bar.tsx`), the indicator picker (`indicator-picker.tsx`) and the settings form every
plugin shares (`options-form.tsx`); floating controls pop in and out with `usePop` (`pop.ts`).

- Props: `bars` (oldest first), `precision`, `label`, `onReachStart`, an optional `registry`,
  controlled `settings`/`onSettingsChange` (series view, indicator instances, magnet, each
  toolbox category's tool, kept colors) and `drawings`/`onDrawingsChange`. Live bars go through
  the `ChartHandle.update` ref, and new history through `ChartHandle.setBars` as it is published,
  so a live bar that follows extends it. `ChartHandle.focus` gives the plot focus for a control
  outside that is about to leave, such as the terminal's Try again.
- Interaction: drag or swipe to pan (with momentum), wheel, trackpad pinch or touch pinch to
  zoom, drag the price axis to scale prices (double click it, or Auto, to fit again), drag the
  time axis to zoom, double click it to reset. A tool places its first anchor on press, its
  second by dragging or clicking, and any more by clicking (on release, so a pinch between taps
  keeps the draft). Clicking or dragging a drawing selects it, and a click on the empty plot
  deselects, while a pan or a pinch keeps the selection: handles move its anchors, dragging
  moves it, and a floating toolbar, dragged by its grip anywhere on the plot (top center by
  default, bottom left on phones), opens its settings, hides it or removes it. Plain keys on the
  focused plot: arrows pan and zoom, `End` returns to the latest price, `Esc` cancels or
  deselects, `Delete` removes the selection, `Cmd/Ctrl Z` undoes (Cmd or Ctrl with plus and minus
  stays the browser's zoom). A control that leaves once used (Auto, the way to the latest price, a
  legend row's Remove, the drawing toolbar's Hide and Remove) hands focus to the plot. Phones pan
  with a horizontal swipe while the page still scrolls vertically; with a tool picked, a drawing
  selected or the prices scaled by hand the plot takes every touch, and the price axis always
  does (a layer over it), so it scales by touch. A swipe the browser takes for scrolling while it
  moves an unselected drawing puts the drawing back; selected, the drawing moves freely.
- Controls: Arc's vertical `floating-button-group` is the toolbox. It has one button per
  drawing tool category, showing the tool picked from it last; the arrow on its edge (on hover,
  keyboard focus, or always on touch screens) opens an Arc `dropdown-menu` of the category's
  tools. A chart holding 200 drawings (`drawingsFull`) offers no tools, their tips say so, and a
  picked tool is put down, as Add indicator stops at 12: a new drawing never drops the oldest.
  Hide and remove in the toolbox act on every drawing; a hidden drawing is skipped by
  drawing and hit tests until Show drawings brings every one back. Arc's keyboard focus
  outline is off on the plot, which takes focus whenever a tool is picked. A `CommandDialog` is
  the indicator picker (searched, grouped by category), and an indicator's legend name
  or a drawing's toolbar opens a popover whose form is built from the plugin's options (inputs,
  selects and checkboxes, without a title for drawings). The drawing toolbar's tips are generic
  (Color, Settings, Hide, Remove); the group's name carries the tool. An indicator's legend row
  takes the pointer along its length, so its hover actions stay shown over its values and the
  gaps between them. Colors are picked only from the
  drawing toolbar for now: its color dot opens Arc's `color-picker` in place in a popover, with
  the chart's theme and kept swatches (`chart-colors.tsx`); indicators keep the line color they
  were given. Quick successive changes to one drawing, such as a dragged color, undo as one
  step.
- Motion: the price scale eases to its range, the newest close eases to each tick, view changes
  from buttons and keys glide; all of it is off under reduced motion.

### Plugins

Series views, indicators and drawing tools are plugins. A `ChartRegistry` (`registry.ts`) lists
them; `defaultRegistry` holds Dexera's own, and `extendRegistry(defaultRegistry, { indicators })`
adds a caller's (pass the result as a stable module constant). The controls list whatever the
registry holds, and stored settings and drawings are parsed against it (`settings.ts`), so a
plugin needs no change anywhere else. Every plugin extends `Plugin` (`plugin.ts`): a stable
`type`, stored with the user's data (never rename a released one), a `name` shown in the
controls and a free Hugeicons `icon`. `type`s are unique per kind; `cursor` (the toolbox's) and `price` (the price pane's key,
`PRICE_PANE`, which no indicator id takes either) are reserved.

| Kind         | Contract                   | Built-ins, one file each                                                    |
| ------------ | -------------------------- | --------------------------------------------------------------------------- |
| Series view  | `series/series.ts`         | candles, line                                                               |
| Indicator    | `indicators/indicator.ts`  | volume, SMA, EMA, Bollinger Bands, RSI, MACD, visible range volume profile  |
| Drawing tool | `drawings/drawing-tool.ts` | trend line, horizontal line, rectangle, parallel channel, Fibonacci, pencil |

- **Options** (`options.ts`) are declared as data: numbers on a `Scale` (bounds and a step),
  choices and toggles. They give each plugin a settings form (`options-form.tsx`), validation of
  stored values and typed values in its code (`defineIndicator`, `defineDrawingTool`; a choice's
  value is typed as its own values). Indicators share `lengthOption()` and `sourceOption()`
  (`indicators/inputs.ts`), whose `PRICE_SOURCES` names each price and how a bar is read for it,
  and read the chosen price into their kernels through `priceInput()`.
- **Indicators and drawings** are instances of a plugin (`ChartItem`: id, type, options, color,
  and `hidden`, set only when true), so one kind can be added several times; a `Drawing` adds its
  anchors. A change from the controls (`ChartItemChange`) goes through `changeItem`
  (`settings.ts`), which checks the options against the plugin's schema, whether the chart or
  the engine applies it.
- **Indicators** (`IndicatorConfig`) A definition names its placement (`overlay` on the price scale,
  `strip` along the bottom of the price pane, `pane` of its own) and `create`s a `Study` per
  instance; `byDefault` puts one on every new chart (volume), and `accent: false` marks one drawn
  only in fixed colors, which then has no color to pick and takes no line color. A study's
  `update(bars, from)` recomputes from bar `from` and keeps earlier values,
  and it describes what to draw as `plots` (`plots.ts`: line, histogram, band, level, zone) that
  the chart renders, scales and puts in the legend. `scale` fixes a range or labels its own ticks
  (RSI), and its `format` labels them; without one, values read through `formatValue`
  (`indicators/format.ts`), two decimals from one up and four significant digits below, so MACD
  on a market priced in fractions of a cent still reads; `range`, `legend` and `draw(frame, paint)` cover what plots cannot say, and `Paint`
  resolves the instance's colors and scale format for them (the volume
  profile bins the visible bars by price in `draw`). A study whose values arrive later, from a
  worker or the network, calls `context.invalidate()`. Kernels in `indicators/compute.ts`
  (`smaOf`, `emaOf`, `deviationOf`, `rsiOf`, `differenceOf`) read number arrays and skip leading
  gaps, so they chain (MACD's signal is an EMA of its line).
- **Colors** are `ChartColor`s (`palette.ts`): a palette index (`PaletteIndex`, typed from
  `PALETTE`: 0 is the ink, 1 to 5 the `--chart-line-*` tokens), which follows the theme, or a
  `#RRGGBB(AA)` hex the person picked, which does not. A pick that matches a palette color in
  the current theme is stored as its index. Plots name `accent`, `accent+1`, `accent+2`, `ink`,
  `muted`, `up` or `down`, resolved against the instance's color, so no plugin holds a color
  value; steps from the ink or a hex color go to the line colors. New indicators take the first
  free line color; drawings start in ink. The picker's swatches are `ChartSettings.swatches`
  (up to seven, the palette at first). A new token goes in `theme.css` and `PALETTE`.
- **Drawing tools** declare a toolbox `category` (the first tool listed in a category is its
  default), `anchors` (a count, or `path` for freehand), `draw` and `hit` on a
  `Shape` (points on the plot, anchors in time and price, options), and `sticky` to stay picked.
  `drawing-tool.ts` has the shared painting and hit helpers (`segment`, `fill`, `tag`, `near`,
  `nearPath`, `extend`). The engine places, selects, moves, reshapes, undoes and stores every
  tool alike; a `Drawing` keeps its `anchors` in time and price.
- **Tests**: `tests/chart.test.ts` runs every registered indicator through history, ticks and a
  new bar and checks the result against a full recompute, checks every registered drawing tool
  hits its own anchors, and that every plugin is named and its option defaults are valid. A new
  plugin is covered by being in the registry; add tests for its arithmetic.

## Loading content

Every wait for content uses `components/loading`
([ADR 0013](../decisions/0013-skullet-loading.md)); nothing else imports `skullet`.

- `Loading` wraps content that has to load. `loading` is true only until the first content or
  its failure: a refetch, a poll, a live update or another page keeps what is shown. Return the
  error or empty state from its children, so neither looks like loading.
- `sample` is markup with the content's own classes, so nothing moves when it arrives: the same
  cards, chart heights and a full page of rows in the reader's row style. Skullet's warning in the
  browser console that the layout jumped means the sample is the wrong size. Use fixed
  filler words without digits, and give an empty chart in a sample words for its axis and tip
  (`CHART_SAMPLE_TEXT` in Intelligence). Never use account data, amounts, or a component that fetches,
  subscribes or submits. Give it no `z-index` or sticky position, which would cover the skeleton.
- `LoadingSample` is only the skeleton, for a wait that is not the content's own: a tab before the
  reader's day is known, or a story its list is still loading.
- `LoadingOverlay` covers content that must stay mounted: the chart, the message log. `LoadingValue`
  stands for one live value, as tall as its counter or the line around it with its bar centred, so
  it sits where the value's glyphs will at any line height. `LoadingShape` stands for a picture. They leave live updates unobserved.
- A picture in a list waits through `useArrival`: shared observers, no request before the row is
  near, a `LoadingShape` only for a row that has been in view for the hold (never one per row), and
  an end to the wait. Such a picture has no `src` while the content around it appears, as Skullet
  would draw a skeleton of its own over it; `useArrival` follows on from the surrounding one.
- `fill` is for content whose parent sets its height.
- Do not set a color, animation, radius, delay or reveal per feature, and never store shapes.
- Say nothing about a list that has not loaded: no zero count, no "all caught up".
- What loads once is `useFetched`, a list that loads a page at a time `usePaged`, and both show
  through `FetchedView` (`components/fetched-view`).
- Give each screen its own sample: rows of people do not stand for a profile or a log. Moderation's are
  in `components/moderation/samples.tsx` and `components/steps/samples.tsx`.
- What has nothing in it says so in the middle of its container, both ways.
- Not for buttons' pending states, streamed replies, typing, toasts or status badges.

Add a case to `tests/e2e/loading.spec.ts`: slow, fast and failing. The browser's layout shift score
cannot compare a skeleton with its content, as they are different elements; compare positions.

## UI, icons and theme

[Arc](https://uiarc.dev/) is the primary component library ([ADR 0004](../decisions/0004-ui-library.md)).
Before writing UI, read the vendored skill in `.claude/skills/arc/SKILL.md` (agents load it
automatically) and pick an Arc component or block. Install from `apps/web`:

```sh
pnpm exec shadcn view @uiarc/<id>
pnpm exec shadcn add @uiarc/<id>
```

[Rare UI](https://rareui.com) takes precedence over Arc for toasts, the dashboard sidebar, the
assistant's working states and any Rare UI component that clearly improves a place
([ADR 0021](../decisions/0021-rare-ui.md), the one statement of that rule). Port a Rare UI item
into `components/rare/` as its section in [UI sources](../../apps/web/UI-SOURCES.md) describes.
Use another registry only for a specific pre-made component neither has. Icons come only
from free Hugeicons (`@hugeicons/react`, `@hugeicons/core-free-icons`), drawn with `Icon`
(`components/icon`): Arc's 1.75 stroke, 16px unless sized, hidden from assistive technology. Record installed source,
hashes and deliberate changes in [UI sources](../../apps/web/UI-SOURCES.md), and keep licence notices.
Prefer documented props, composition and `className` over editing registry internals.

Surfaces and controls are black and white: `<html data-theme="dark" data-accent="neutral">`, Arc's
`foundation.css`, then `src/app/theme.css`. Use semantic tokens (`--background`, `--surface`,
`--foreground`, `--text-secondary`, `--border`, ...) rather than raw colors. Meaningful color appears on
the assistant's avatar (`--assistant` blue shading to `--assistant-highlight` cyan, with
`--assistant-eye`), so the AI's presence stands out; the chart's `--market-up` green and
`--market-down` red candles and its muted lines for indicators and drawings (`--chart-line-1` to `-5`); Arc's status tokens (`--success` for the alerts' live dot); the hue of each kind of attached account data
(`--attachment-trade`, `--attachment-positions`, `--attachment-orders`,
`--attachment-portfolio`), on its chip's icon and border only; and asset logos, which keep their brand colors. Corners stop at 10px
(`--radius-control`, the tool tabs' radius): use `--radius-control` or `--radius-small`, and keep
`--radius-pill` for true circles such as avatars. Every style is a
CSS module on those tokens; `src/app/globals.css` only resets elements. Anything that scrolls uses
Arc's `ScrollArea`, the app's one thin overlay scrollbar: the conversations, the dashboard's page,
dialogs and drawers, the command palettes' results, the alerts and notifications lists and the
time picker's list. What still scrolls natively (the document on a phone or a public page, the
phone's account sheet) gets the same thin, muted thumb from `globals.css`. There is no Tailwind: port
a Tailwind-based registry component to a CSS module ([ADR 0004](../decisions/0004-ui-library.md)).
Portfolio also uses semantic color, per the owner's 2026-10-11 amendment: gain/loss tokens
(green/red), cost (amber), value (blue) and reference (violet). Its CSS module maps these to
Arc's theme-aware tokens, including the portaled trade drawer. Long/short direction is
green/red at the owner’s request; P&L color follows its result independently. Signs and labels
always carry the meaning too. Animated
counters accept `--counter-color`, defaulting to foreground for all other consumers.
Product name and description come from `src/lib/site.ts`. Copy is sentence case with no eyebrow labels and no em dashes.

No meta subtitles. A heading, lede or note never narrates how a figure is made or kept: no update
cadence ("Updated weekly"), as-of or report dates ("Week to Dec 1"), method or sample ("From 5
years of daily prices"), freshness ("Worked out 2 hours ago") or a restatement of what the control
already shows. Default to no subtitle at all. A figure's own unit or comparison may sit under it
("Typical ±4%"). Data that is late gets a Stale badge, and the method belongs in docs.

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

Run TypeScript and build checks. The browser smoke suite runs every test on desktop; tests
tagged `PHONE` (`tests/e2e/fixtures.ts`) also run on a reduced-motion touch phone: touch,
phone navigation and layout, reduced motion and each feature's main journey. Tests that set
their own widths or check logic and routes run once. The suite covers landing playback and waitlist states, sign up with a username and its
cookie flags, sign in with an emailed code, wrong codes, refused passwords, a taken username, a code for an address without an account, rate limits,
delivery failure, cross-site refusal, sign out, the status page, and
the terminal (chart, live updates, interval and market changes, the chart's views, indicators,
drawing, panning back and returning to the latest price, and its settings and drawings across a reload, cited assistant replies, the
declined signal request and the terminal routes' validation), and alerts: a refused level,
creating one that fires at once with its toast and notification, restarting, editing, copying,
deleting, each view's menu (Restart all, the confirmation before Delete all, cancelling it), marking notifications read, Focus hiding toasts and counts across a reload until it
ends, the control center's details (presets, kinds, pause, deafening, Streaming's blur), and a
chat mention reaching the person mentioned until they turn mentions off. No wallet
library is selected.
