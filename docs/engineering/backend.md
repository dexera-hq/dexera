# Backend and contracts

Owner: Dexera maintainers | Reviewed: 2026-10-10

`apps/api` is a Rust crate compiled to WebAssembly and deployed as the private `dexera-api`
Cloudflare Worker ([ADR 0003](../decisions/0003-cloudflare-hosting.md)). One axum router serves
both the Worker entry (`src/worker_entry.rs`, wasm only) and native tests. Storage
(`AuthStore`, `ChatStore`, `PictureStore`), email (`Mailer`), time (`Clock`, `Timer`) and
providers (`MarketData`, `Assistant`) are traits: D1, R2, Resend, `Date.now()`, `setTimeout`
and the configured providers in the Worker; memory, a recording mailer, a fixed clock that
sleeping advances and the mock providers in tests.

Values are typed where they enter. `auth::credentials` holds `EmailAddress`, `Username`,
`EmailCode`, `SessionToken` and `RoomPassword`, and `auth::password` holds `AccountPassword`
and its Argon2id `PasswordHash` (parsed once; codes, tokens and passwords redact their `Debug`
output), with the digests that represent them at rest. `store` holds record ids (`CodeId`,
`AccountId`, `RoomId`, `AvatarId`), `Login` (a username or an address) and records;
`clock::Timestamp` is Unix milliseconds with `Duration` arithmetic; auth limits are `Duration`
constants in `auth`. `config::Config` and `config::Providers` read every `Setting` through one
function, so the Worker entry only supplies the lookup and the parsing is tested natively.
Refusals are typed (`ConfigError`) and name the setting and what it accepts, never the value.

| Route                                                                       | Meaning                                                                    |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `GET /healthz`                                                              | Liveness only                                                              |
| `GET /readyz`                                                               | Configuration is valid and D1 answers a query (503 if not)                 |
| `POST /v1/auth/email-codes`                                                 | Emails a six digit code (202), rate limited; checks a new `username`       |
| `POST /v1/auth/accounts`                                                    | Signs up: code, username and password; returns a session (201)             |
| `POST /v1/auth/session`                                                     | Signs in to an existing account with a code (201)                          |
| `POST /v1/auth/password-session`                                            | Signs in with a username or address and password (201), limited            |
| `GET /v1/auth/session`                                                      | Returns the account for a bearer token                                     |
| `DELETE /v1/auth/session`                                                   | Revokes a session (204)                                                    |
| `GET /v1/market/instruments`                                                | The instrument catalog and its data source; requires a session             |
| `GET /v1/market/candles`                                                    | Candle history, oldest first; `before_ms` pages back; session              |
| `GET /v1/market/stream`                                                     | SSE: forming candle, closed candle and ticker each second; session         |
| `POST /v1/assistant/replies`                                                | SSE: reasoning and tool calls, citations, text deltas, done; session       |
| `PUT, DELETE /v1/account/avatar`                                            | Sets (PNG, JPEG or WebP up to 64 KiB, base64) or removes the picture       |
| `GET /v1/avatars/{avatar}`                                                  | A picture's image from R2, cached for good; `nosniff`, sandboxed           |
| `GET /v1/chat/rooms`                                                        | Public rooms and the person's private rooms                                |
| `POST /v1/chat/rooms`                                                       | Creates a room (201); a password makes it private                          |
| `DELETE /v1/chat/rooms/{room}`                                              | Deletes a room its creator owns (204), with members and messages           |
| `POST /v1/chat/memberships`                                                 | Joins a room by name and password; one refusal for any mismatch            |
| `GET /v1/chat/rooms/{room}/messages`                                        | A page of 50 messages, oldest first; `before` pages back                   |
| `POST /v1/chat/rooms/{room}/messages`                                       | Posts a plain-text message (201), 30 a minute; `reply_to` answers one      |
| `PATCH /v1/chat/rooms/{room}/messages/{message}`                            | Edits the person's own message                                             |
| `DELETE /v1/chat/rooms/{room}/messages/{message}`                           | Deletes the person's own message (204)                                     |
| `PUT, DELETE /v1/chat/rooms/{room}/messages/{message}/reactions/{reaction}` | Adds or removes the person's reaction                                      |
| `PUT, DELETE /v1/chat/rooms/{room}/typing`                                  | Shows the person typing for 6 seconds, or stops (204)                      |
| `GET /v1/chat/rooms/{room}/stream`                                          | SSE: changes after revision `after`, who is typing, heartbeats; 10 minutes |

Errors share one shape: `{ "error": { "code", "message", "retry_after_seconds"? } }`; messages
are safe to show to people. The responses the web application answers with itself (invalid
request, signed out, each domain's outage) are exported with the contract
(`ApiError::shared`), so both use the same status and wording. Auth rules are in
[ADR 0005](../decisions/0005-email-code-auth.md) and [ADR 0008](../decisions/0008-usernames-and-passwords.md).
The API trusts `x-dexera-client` (the visitor IP) because only the web Worker can reach it.

## Configuration

| Name                 | Kind   | Notes                                                               |
| -------------------- | ------ | ------------------------------------------------------------------- |
| `DB`                 | D1     | Database `dexera`; migrations in `apps/api/migrations`              |
| `PICTURES`           | R2     | Bucket `dexera-pictures`; without it picture routes answer 503      |
| `AUTH_SECRET`        | Secret | At least 32 bytes; keys code, client, login and room digests        |
| `EMAIL_DELIVERY`     | Var    | `resend` in production; `log` only with `DEXERA_ENVIRONMENT=local`  |
| `RESEND_API_KEY`     | Secret | Required for `resend`                                               |
| `EMAIL_FROM`         | Var    | `Dexera <auth@send.usedexera.com>`                                  |
| `DEXERA_ENVIRONMENT` | Var    | `production` or `local`                                             |
| `MARKET_DATA`        | Var    | `mock` (local only) or unset; unset makes market routes answer 503  |
| `ASSISTANT`          | Var    | `mock` (local only, needs `MARKET_DATA`) or unset                   |
| `CHAT_SIMULATION`    | Var    | `mock` (local only) or unset; simulated people chat in public rooms |

Missing or invalid configuration does not crash the Worker: liveness still answers, while auth
routes and readiness return 503 and the log names the missing setting, never its value.

`config::manifest` exports the setting names (variables and secrets), the D1 and R2 bindings, the local
development settings (`LOCAL_SETTINGS`) and the secrets' rules as `contracts/settings.json`.
The dev runner writes the local settings from it, the deploy script syncs and pre-checks the
secrets it lists, and a harness test holds `wrangler.jsonc` to its variables.

Requests receive a UUID request ID; valid canonical incoming UUIDs are propagated. JSON logs
contain matched route patterns and event names, not raw paths, queries, headers, bodies,
addresses, codes, passwords or tokens. The local `log` mailer is the exception by design: it prints codes
so development and smoke tests can sign in without email.

## Providers and mocks

Market data and the assistant depend on provider ports so a vendor can be added as an adapter
without touching routes or the frontend ([ADR 0006](../decisions/0006-mock-providers.md)).
`src/mock` holds the local adapters. They are deterministic functions of a seed and the time:

- `mock::market`: fourteen spot and perpetual instruments on a venue named `Simulated`. Log price is ten octaves of value noise
  (20 seconds to 60 days, amplitude proportional to the square root of the period) plus
  per-second jitter, so any candle at any interval is computed on demand, history agrees with
  the stream, and history starts on 2024-01-01. The stream wakes after each whole second.
- `mock::assistant`: reads candles and the ticker through `MarketData`, picks a topic from the
  question (overview, levels, volatility, news, or a declined buy/sell request), cites the
  market data and simulated headlines it used, and streams like a model with tools: its plan
  as reasoning, one tool call per piece of evidence with realistic pauses, a short analysis,
  then the cited text in paced deltas. Questions may attach account data by kind
  (`latest_trade`, `open_positions`, `open_orders`, `portfolio`, each at most once). There is
  no account service yet, so `mock::account` simulates it from the session's account, the
  instrument and the hour, priced around the last hourly close: an `account_data` tool call
  reads each, and the reply cites it (`account` evidence) after the market sources. That close
  is read alongside the other market evidence; when it is unavailable the account reads fail
  and the reply says it used market evidence only, rather than pricing the account at the live
  tick. Kinds are read for the authenticated account only; a request cannot name another
  account. The contract states the limits (`uniqueItems`, `maxItems`), and a test holds them to
  the Rust constants and `AssistantAttachment::ALL` to the enum.

Every market response names its `source` (`simulated` for the mock). Streams are bounded: a
market stream ends after 600 updates and a reply after 4,000 events, and clients reconnect.
Assistant requests carry at most 20 messages of 2,000 characters; the 256 KiB body limit holds
the largest valid request at the worst JSON encoding. Citation links are passed on only when
they are `https`; the API drops any other. Prices
are display values rounded to the instrument's tick, not accounting amounts.

- `mock::chat`: forty simulated people (usernames, time zones, favourite rooms, a voice, and a
  photo, drawn or anime-like avatar, robot, cat or initials) chat around the clock in seven
  public rooms (Lobby, Bitcoin, Ethereum, Solana, Perps, Memecoins, Off topic). Each room's
  time is cut into two-minute scenes; whether a scene holds a conversation, which of about 150
  scripts or 115 one-off lines, who of the regulars awake at that hour takes part, and when each
  line, reply, reaction and typo fix lands are functions of the room, the scene and a seed.
  Lines quote `mock::market` prices. Simulated people also answer real people in their rooms:
  mentions always, greetings, asset names and questions usually, with replies and reactions.
  Unlike the other mocks it writes what it plays, through `SimulationStore`: its people are
  accounts (addresses at `simulated.dexera.invalid`, no password), its rooms public rooms, its
  lines messages, so people can reply and react to them. Listing rooms seeds them; reading a
  room plays it from where it was last played (at most an hour back) in one D1 batch claimed
  in `chat_simulation`, so concurrent requests never write a line twice. Who is typing is
  computed, not stored. Pictures are fetched once over HTTPS from DiceBear, pravatar and
  RoboHash (constant URLs, checked like uploads, 1.5 seconds each) into R2 when rooms are listed
  and from open streams; a person whose picture cannot be fetched shows initials.

To add a provider: implement the trait in a new adapter module, accept a new value for its
setting in `config::Provider`, select it in `worker_entry::state_from`, and add contract tests.
`config::Providers` configures each domain on its own and refuses an assistant without market
data.

## Chat

`chat` serves rooms between people over the `ChatStore` port (D1 in the Worker, memory in
tests), configured with the auth services because every route needs a session; without it the
routes answer 503 in chat's words. Private rooms store a keyed digest of their password bound
to the room id, are listed only to their owner and members, and answer 404 by id to anyone
else. Looking a room up by name (joining, or creating a room whose name turns out taken) is
limited to 10 per account per 15 minutes, and password checks against one private room to 20
per 15 minutes from all accounts together, each counted before the check; a public room joins
without a password. Creating rooms (20 per owner) and posting (30 a minute) are limited in the
statement that stores them. People appear under their username (a generated
`Trader 3F9A1C2B77D0`, 48 bits of the account id, for an account made before usernames), never
their email, with their account's profile picture; message queries join the accounts table for
both.
Authors edit and delete their own messages (others get 403 `message_not_owned`); a deleted
message keeps its row with an empty body so streams can report it. Replies name a message in
the same room; anyone who can open a room adds reactions from a fixed set of eight. Every change
gives the message the room's next revision (replies to an edited or deleted message get one
too, so their preview updates). A room's stream reads the room's latest revision and who else
is typing once a second, in one D1 round trip of two indexed reads, and runs the full message
query only when the revision moved past the client's. Typing marks last 6 seconds (clients
renew them) and list people in the order they started, so renewing never reorders them. A
stream sends a heartbeat every 15 quiet reads and, every 15 reads, checks that its session is
still live and the person can still open the room; it ends then, or at the session's expiry,
so signing out or deleting the room stops it within 15 seconds. The daily cron deletes join
attempts past their window and lapsed typing marks. The
design and its limits are in [the chat plan](../plans/active/chat-rooms.md).

## Accounts and pictures

Sign up checks the username, then the emailed code, then stores the account with an Argon2id
hash of the password; a code signs in only to an existing account, and password sign in counts
each attempt per username or address and per client before checking it (10 and 30 per 15
minutes, `password_attempts`; the daily cron removes old rows). See
[ADR 0008](../decisions/0008-usernames-and-passwords.md).

`avatar` stores profile pictures in R2 through the `PictureStore` port (`avatars/<id>`, memory in
tests) and keeps which picture an account shows in `accounts.avatar_id`. An upload writes the new
object, points the account at it, then deletes the replaced one; a picture no account shows is
never served. Bytes are sniffed on upload and again when served
([ADR 0009](../decisions/0009-r2-profile-pictures.md)). The routes are ready for a settings page;
the web app does not offer uploads yet.

## Schema changes

Add a numbered SQL file to `apps/api/migrations`; never edit an applied one. The runner applies
migrations to the local D1 on each start, and deployment applies them remotely before the new
Worker goes live, so a migration must work with the previous Worker version still running.

## Contract loop

1. Update the Rust model and utoipa annotation together. A new route is a handler with
   `#[utoipa::path]` added to the `api!` list in `lib.rs`; the router and the document both
   come from that list, and every schema the routes reference is collected from them. Lists of
   variants (`Interval::ALL`, `Setting::ALL`) derive strum's `VariantArray`, so a new variant
   cannot be left out. Constrained values
   (`EmailAddress`, `EmailCode`, `SessionToken`, `Timestamp`, `InstrumentId`, `Interval`) use
   `schema::named_schema!` so their schema reads the same constants their parser enforces.
   Enums are named schemas, never inlined. Utoipa takes literal `maxItems` and `maximum`; a test
   next to the route holds them to the constants.
2. Run `pnpm contracts:generate`.
3. Review `contracts/openapi.json`, `contracts/settings.json` and the files in
   `packages/api-client/src/generated/`.
4. Add contract/behavior tests, then run `pnpm check`.

`packages/api-client` validates responses before returning typed data and exports guards for
request bodies and session tokens. Every component schema gets a TypeScript type and a
validator; validators are compiled to standalone code at generation time because Workers forbid
runtime code generation. `generated/contract.ts` also holds `API_ENUMS` (every enum's values),
`API_LIMITS` and `API_ERRORS` from the document's `x-dexera` extension. CI regenerates in memory
and detects drift.

Future monetary values need explicit decimal units and rounding; UTC time, calculation versions,
dataset references and idempotency must be decided before implementing financial behavior.
