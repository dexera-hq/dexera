# Security and release boundaries

Owner: Dexera maintainers | Reviewed: 2026-12-09

The stack has sign up with a username confirmed by an emailed code, sign in with a code, and
server sessions ([ADR 0005](../decisions/0005-email-code-auth.md),
[ADR 0008](../decisions/0008-usernames-and-passwords.md)), and passwords set at sign up or in
settings ([ADR 0024](../decisions/0024-passwords-back-on.md)).
It has no transaction, signing or strategy execution capability, and accounts carry no
entitlements. Wallets can be linked to be read, by proving an address with a signed message
([ADR 0018](../decisions/0018-read-only-wallets.md)).

Sign in offers an emailed code or a password; there are no passkey or single sign-on buttons.
Signed-in visitors are redirected on the server, and the only return path followed after sign in
is a dashboard path on this site (`safeNext`). A session cookie the API refuses is cleared by
`GET /api/auth/expired`, which removes nothing the API still accepts, so a cross-site link cannot
sign anyone out ([ADR 0025](../decisions/0025-session-redirects.md)).

## Implemented controls

- The Rust API Worker has no public route; only the web Worker's service binding reaches it.
- Codes, client IPs and session tokens are stored only as digests. Codes are single use,
  expire in ten minutes, allow five attempts and are rate limited per address and per client.
  The limits are checked in the same D1 statement that stores a code, so parallel requests
  cannot pass them together. IPv6 clients are limited per /64 network. A failed delivery still
  counts and still invalidates older codes.
- A username change reaches only the session's own account; a request cannot name another, and
  the write checks in the same statement that the session is live. Five an hour per account
  ([ADR 0014](../decisions/0014-account-settings.md)).
- Passwords are stored only as Argon2id hashes (19 MiB, two passes, a random salt each) and
  never logged. Password sign in is limited to 10 attempts per username or address and 30 per
  client per 15 minutes, counted before the check; a wrong password, an unknown name and an
  account without a password get the same 401 after the same hashing work. A code signs in only
  to an existing account, and only the right code learns that an address has no account or
  already has one; a taken username is refused before any code is sent (usernames are public).
- Settings set or change only the session's own password. A first password needs a fresh emailed
  code, so a session alone never creates a lasting way in; a change takes the current password or a
  code. Ten tries per account per 15 minutes, apart from sign in's. A change ends every session of
  the account in the same batch, and a sign in that checked an older hash starts none. The code's
  email says it sets a password, so an unrequested one warns its owner
  ([ADR 0024](../decisions/0024-passwords-back-on.md)).
- Every API route is rate limited by class, per account or per network, and tests fail on one that
  is not ([ADR 0016](../decisions/0016-rate-limits.md)). Memory limits stop floods in the isolate
  they reach and cost no storage; they are not exact across isolates. What must be exact is counted
  in the D1 statement that does the work. Limits are public: nothing depends on their being secret.
- Made up session tokens are counted for the visitor's network before they reach D1. The address
  comes only from `cf-connecting-ip`, which Cloudflare overwrites; it is kept only as a keyed digest,
  in memory or in the rows of exact limits, and never logged.
- The session token lives only in an `__Host-` cookie: HttpOnly, Secure, SameSite=Lax, Path=/.
- State-changing auth routes require an `Origin` that matches the `Host` header.
- Mentioning people, repeating a message, reacting, editing and creating rooms have limits of their
  own, so a room cannot be flooded inside the limit on posting. Accounts created from one network
  are limited to 30 a day in the statement that creates them, found through the codes' keyed client
  digests; no new data is stored.
- Request bodies are size-limited in Next (2 KiB) and the API (4 KiB) and strictly parsed.
- The dashboard and the market and assistant routes require a session: pages redirect to
  `/login` on the server, and the Rust API checks the bearer token on every market and
  assistant request. The `next` return path accepts only dashboard paths on this site.
- Assistant replies require a session; the browser never sees the token. Model output is
  plain text rendered without HTML, and the assistant is designed to decline buy or sell
  signals. Nothing it returns reaches any execution path (none exists).
- Market logos from the venue are untrusted SVG: the API rebuilds them from an allowlist, refuses
  anything that could load, and serves them with `nosniff` and a sandboxing policy to `<img>` only
  ([ADR 0015](../decisions/0015-market-logos.md)).
- News feeds are untrusted XML: a strict reader refuses document type declarations and any entity
  but XML's own, caps every field and the document (1 MiB), keeps only `https` links on the source's
  host, and the page renders headlines as text. The story's text is read once to classify it and
  never stored or logged. Logs carry counts only. Market impact is Dexera's untrusted reading and
  reaches no execution path ([ADR 0019](../decisions/0019-news-ingestion.md)).
- Mock providers are refused unless `DEXERA_ENVIRONMENT=local`; production market routes serve
  Hyperliquid's public data (no key, validated, `source: "hyperliquid"`) or answer 503 rather
  than fabricate prices, and mock responses are labelled `simulated`. The chat
  simulation (`CHAT_SIMULATION=mock`) writes simulated accounts, rooms and messages only into
  the local D1, with addresses at the reserved `simulated.dexera.invalid` domain and no
  password. It fetches its people's pictures from constant HTTPS URLs (never a request's
  input), checks them like uploads and stores them in the local R2.
- Message edits, deletions and typing marks are allowed only to the message's author or the
  person typing, and every message route answers 404 for a room the person cannot open.
  A deleted message's text is cleared from storage, with its reactions.
- Who moderates whom is decided in Rust on every request from the roles stored then, never from
  anything the client sends, and the D1 statement that acts requires those facts unchanged, so a role,
  ban or transfer made meanwhile refuses the action instead of passing it ([ADR 0017](../decisions/0017-chat-moderation.md)).
  Every effect is stored with its row in an append-only log. A banned, removed or timed out person is
  checked in the statements that post, edit, react, list, search and notify, and by open streams.
- Platform staff hold no power in private rooms and cannot open them: they see only a message that was
  reported there, once they open its report, which is recorded. Staff routes, rooms and reports answer
  404 to anyone else.
- The first admin is made by an operator command against D1 (`pnpm admin:grant`); no request can.
- A report keeps a copy of the message, who reported it and why, for the time in
  [moderation](moderation.md). Who reported is shown to staff alone, never to the person reported,
  nor to a room's owner or moderators. None of it is logged.
- Assistant bodies are limited to 256 KiB in Next and the API (enough for the largest valid
  request), and every stream is bounded. Provider citation links reach the page only when
  they are `https`, checked in the API and again before rendering.
- Chat requires a session. Private rooms are listed only to their owner and members, and every
  room route answers 404 by id to anyone else, as for an unknown id. Room passwords are stored
  as keyed digests bound to the room and compared in constant time. Looking rooms up by name
  (joining, or being told a name is taken) is limited to 10 per account per 15 minutes, and
  password checks against one private room to 20 per 15 minutes from every account together,
  so guesses spread over many accounts gain nothing; every mismatch is refused the same way.
  Creating rooms and posting are rate limited per account in the statement that stores them.
  Streams check their session every 15 seconds and end at its expiry, so signing out stops
  them. People
  appear under their username, never their email address, and messages render as plain text.
- Alerts and notifications require a session and are read, changed and streamed only for their
  owner: every query names the owner, and another account's id answers 404 like an unknown one.
  Alerts only notify; nothing they do reaches an execution path. Custom messages are one line
  of at most 200 characters, rendered as plain text. Streaming blurs what is marked
  `data-sensitive` (the email, alert messages, quoted chat) and keeps alert messages and what a
  mention said out of toasts; blurring is for screen sharing, not access control, as the text
  stays in the page. Each account keeps at most 100 alerts, an
  every-time alert fires at most once a minute, and notifications are deleted after 30 days.
- A chat message notifies the people it mentions only if they can read its room (any account
  for a public room; the owner or a member for a private one), checked in the statement that
  stores the notification, never its author, and at most 10 per message. The notification
  carries the room's name and the start of the message, which the person could read anyway; a
  mention of someone outside a private room stores nothing, so it reveals neither the room nor
  the message. Deleting the message or the room deletes its mentions.
- Profile pictures are accepted by the API only as PNG, JPEG or WebP of at most 64 KiB (by their
  leading bytes; never SVG), kept in a private R2 bucket, and served only to signed-in people
  through the web Worker, with their type sniffed again, `nosniff` and
  `Content-Security-Policy: default-src 'none'; sandbox`. A replaced or removed picture is
  never served, even if deleting its object failed.
- When the API cannot confirm a session, the dashboard says it is unavailable and keeps the
  person signed in; only a 401 or a missing cookie counts as signed out.
- Logs carry event names and route patterns only. The local `log` mailer, which prints codes,
  is refused unless `DEXERA_ENVIRONMENT=local`.
- Secrets (`AUTH_SECRET`, `RESEND_API_KEY`, Cloudflare credentials) live in GitHub Actions
  repository secrets and Worker secrets, never in source or fixtures.

## Waitlist

- `POST /v1/waitlist` needs no session. The web route checks the origin, the body's size and its
  shape before forwarding, and the API parses the address again.
- The address is stored in clear, because it is read again to invite the person. Nothing joins it
  to an account, no route reads the list, and no log line or event carries an address.
- An address that is already listed gets the same answer as a new one, and a network at its limit
  is refused whether or not the address is listed, so no answer says who is on the list.
- A network may ask 30 times a day. The limit counts requests, not new addresses
  (`waitlist_attempts`, counted by the statement that inserts), so what is left of it says nothing
  about the list either. The daily cleanup deletes requests older than a day.
- The consent line under the form is the only notice until the legal pages exist
  ([technical debt](../plans/tech-debt.md)).

## Watchlists

Watchlists are authenticated and owner-scoped. A request never supplies an account ID;
the store derives it from the session for every read/write. Documents have bounded lists,
names and instruments; newly added markets must exist in the market catalog. Atomic revision
checks prevent lost updates, including concurrent first writes. A stream of prices follows its
session and ends within fifteen seconds of it. Prices are read-only and
never reach an execution path. The browser stores no watchlist records in localStorage.

## Wallets

Linking a wallet needs a session and one signature over text the API wrote, stored and checks
itself; a request can change neither its domain, account, chain nor purpose. Each text is used once,
by the first attempt, in one D1 transaction, and lives five minutes. Only the canonical 65 byte
signature of the address itself passes. Linking signs nobody in, no route or query goes from an
address to an account, and every statement names the owner. Addresses, names and messages are never
logged or put in URLs. Disconnecting deletes the wallet and everything read for it. There is no code
that asks a wallet for anything but its address, its chain and this signature.

## Requirements carried from the product specification

- Enforce ownership and authorization on the server for every private resource.
- Keep model output, retrieved content and strategy code outside signing and risk enforcement.
- Bound execution permissions by wallet, market, amount, loss, expiry and revocation.
- Reconcile uncertain submissions before retrying. A network timeout does not prove no order exists.
- Isolate untrusted code with measured CPU/memory/time and network/filesystem restrictions.
- Keep publication, subscription entitlement and execution permission as distinct states.
- Apply private-context minimization and explicit provider data policies to AI use.
- Preserve source, dataset and calculation versions; do not fabricate live data on failure.

These requirements are recorded for future implementation; they are not guarantees provided by
the current stack. Their design and acceptance tests belong in later plans.

## Before enabling real funds

Notion requires reviewed signing/permissions, code isolation, tested caps/stop/reconciliation,
privacy and venue/legal feasibility. Production releases require explicit approval, a rollback
target and post-deployment evidence. CI/preview environments must never gain real signing access.
The current deploy workflow ships the whole application, which has no real-funds access.

## Repository hygiene

Commit environment examples only. Avoid logging bodies, raw URLs, secrets, wallets, private trade
details or prompts. Review new dependency licenses and registry source before installation.
Pinned versions and lockfiles support reproducibility; they do not prove dependency safety.
Keep GitHub permissions minimal; the deploy job reads repository contents only. GitHub
secret scanning with push protection is on. Add provider-specific scanning and supply-chain
policy as integrations grow.
