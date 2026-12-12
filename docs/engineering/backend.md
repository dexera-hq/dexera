# Backend and contracts

Owner: Dexera maintainers | Reviewed: 2026-12-07

`apps/api` is a Rust crate compiled to WebAssembly and deployed as the private `dexera-api`
Cloudflare Worker ([ADR 0003](../decisions/0003-cloudflare-hosting.md)). One axum router serves
both the Worker entry (`src/worker_entry.rs`, wasm only) and native tests. Storage
(`AuthStore`, `ChatStore`, `AlertStore`, `NotificationStore`, `PictureStore`), email (`Mailer`), time (`Clock`, `Timer`) and
providers (`MarketData`, `WalletVenue`, `Assistant`) are traits: D1, R2, Resend, `Date.now()`, `setTimeout`
and the configured providers in the Worker; memory, a recording mailer, a fixed clock that
sleeping advances and the mock providers in tests.

Values are typed where they enter. `auth::credentials` holds `EmailAddress`, `Username`,
`EmailCode`, `SessionToken` and `RoomPassword`, and `auth::password` holds `AccountPassword`
and its Argon2id `PasswordHash` (parsed once; codes, tokens and passwords redact their `Debug`
output), with the digests that represent them at rest. `store` holds record ids (`CodeId`,
`AccountId`, `RoomId`, `AlertId`, `AvatarId`), the serial numbers storage counts up (`MessageId`
and `NotificationId` from 1, `Revision` from 0; named in the contract and refused below their
minimum in bodies, queries and paths), `Login` (a username or an address) and records;
`chat::AuthorName` is how a person appears as an author, in messages, typing lists and mentions;
`clock::Timestamp` is Unix milliseconds with `Duration` arithmetic (`HOUR`, `DAY`, `WEEK` and
`hours`, `days`, `weeks` build them), `clock::Span` a stretch of time, and `clock::CivilDate` is
the one calendar conversion every written or read date goes through: weekdays (`Weekday`), month
and week steps, ISO `YYYY-MM-DD` both ways, and civil times in New York, London or UTC
(`Zone`). Date arithmetic does not count milliseconds by hand. Auth limits are `Duration`
constants in `auth`. `config::Config` and `config::Providers` read every `Setting` through one
function, so the Worker entry only supplies the lookup and the parsing is tested natively.
Refusals are typed (`ConfigError`) and name the setting and what it accepts, never the value.

| Route                                                                       | Meaning                                                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `GET /healthz`                                                              | Liveness only                                                                           |
| `GET /readyz`                                                               | Configuration is valid and D1 answers a query (503 if not)                              |
| `POST /v1/waitlist`                                                         | Lists an address once (204), 30 new sign-ups a network a day. A repeat answers the same |
| `POST /v1/auth/email-codes`                                                 | Emails a six digit code (202), rate limited. Checks a new `username`, or words a reset  |
| `POST /v1/auth/accounts`                                                    | Signs up: code, username and password. Returns a session (201)                          |
| `POST /v1/auth/session`                                                     | Signs in to an existing account with a code (201)                                       |
| `POST /v1/auth/password-session`                                            | Signs in with a username or address and the password (201), limited                     |
| `POST /v1/auth/password-reset`                                              | Resets a forgotten password with a code, ends every session (201)                       |
| `GET /v1/auth/session`                                                      | Returns the account for a bearer token                                                  |
| `DELETE /v1/auth/session`                                                   | Revokes a session (204)                                                                 |
| `GET /v1/market/instruments`                                                | The instrument catalog and its data source. Requires a session                          |
| `GET /v1/market/candles`                                                    | Candle history, oldest first. `before_ms` pages back. Session                           |
| `GET /v1/market/logos/{instrument}`                                         | The venue's logo, rebuilt from an SVG allowlist, cached for a day. Session              |
| `GET /v1/market/stream`                                                     | SSE: forming candle, closed candle and ticker each second. Session                      |
| `GET /v1/portfolio`                                                         | Calculated snapshot for the session owner, with period and history filters              |
| `GET /v1/intelligence/articles`                                             | Stored stories, newest first. Category, market, source and time-span filters            |
| `GET /v1/intelligence/articles/{article}`                                   | One story with its categories, impact and provenance. 404 once expired                  |
| `GET /v1/intelligence/overview`                                             | Stories per tracked market and category, by hour, over a span of up to 25 h             |
| `GET /v1/intelligence/positioning`                                          | Every futures market's positioning this week against its last three years               |
| `GET /v1/intelligence/positioning/{market}`                                 | Three years of each trader group's net for one futures market                           |
| `GET /v1/intelligence/seasonality/{instrument}`                             | A tracked market's seasonality, volatility and range. 404 until computed                |
| `GET /v1/intelligence/funding`                                              | Every tracked market's funding read so far: latest rate against its history             |
| `GET /v1/intelligence/funding/{instrument}`                                 | A tracked market's hourly funding over 90 days. 404 until read                          |
| `GET /v1/intelligence/calendar`                                             | Scheduled events and economic releases over up to 92 days, with filters                 |
| `GET /v1/intelligence/calendar/events/{event_id}`                           | Historical and upcoming prints for one economic calendar series                         |
| `GET /v1/intelligence/outlook`                                              | Each tracked market's lean and weighted factors from every context source               |
| `POST /v1/assistant/replies`                                                | SSE: reasoning, tool calls, citations, declined, text deltas, done. Session             |
| `PUT /v1/account/username`                                                  | Changes the session's own username, limited (ADR 0014)                                  |
| `GET, PUT /v1/account/password`                                             | Whether one is set; sets or changes it with a proof, new session (ADR 0024)             |
| `POST /v1/account/password/email-code`                                      | Emails the session's own address a code that proves a password change (202)             |
| `PUT, DELETE /v1/account/avatar`                                            | Sets (PNG, JPEG or WebP up to 64 KiB, base64) or removes the picture                    |
| `GET /v1/avatars/{avatar}`                                                  | A picture's image from R2, cached for good. `nosniff`, sandboxed                        |
| `GET /v1/chat/rooms`                                                        | Public rooms and the person's private rooms                                             |
| `POST /v1/chat/rooms`                                                       | Creates a room (201). A password makes it private                                       |
| `DELETE /v1/chat/rooms/{room}`                                              | Deletes a room its creator owns (204), with members and messages                        |
| `POST /v1/chat/memberships`                                                 | Joins a room by name and password. One refusal for any mismatch                         |
| `GET /v1/chat/rooms/{room}/messages`                                        | A page of 50 messages, oldest first. `before` pages back                                |
| `POST /v1/chat/rooms/{room}/messages`                                       | Posts a plain-text message (201), 30 a minute. `reply_to` answers one                   |
| `PATCH /v1/chat/rooms/{room}/messages/{message}`                            | Edits the person's own message                                                          |
| `DELETE /v1/chat/rooms/{room}/messages/{message}`                           | Deletes the person's own message (204)                                                  |
| `PUT, DELETE /v1/chat/rooms/{room}/messages/{message}/reactions/{reaction}` | Adds or removes the person's reaction                                                   |
| `PUT, DELETE /v1/chat/rooms/{room}/typing`                                  | Shows the person typing for 6 seconds, or stops (204)                                   |
| `GET /v1/chat/rooms/{room}/stream`                                          | SSE: changes after revision `after`, who is typing, heartbeats. A minute                |
| `GET, POST /v1/alerts`                                                      | The person's alerts, newest first. Or create one (201), armed                           |
| `PUT, DELETE /v1/alerts/{alert}`                                            | Replace an alert's definition and restart it. Or delete it (204)                        |
| `POST /v1/alerts/{alert}/restart`                                           | Restart a triggered or expired alert. 409 once its expiration passed                    |
| `POST /v1/alerts/restart`                                                   | Restart the listed stopped alerts in one write. Every listed alert                      |
| `POST /v1/alerts/delete`                                                    | Delete the listed alerts in one statement (204)                                         |
| `GET /v1/alerts/changes`                                                    | A tab's check: the version, and when it moved the alerts and notifications              |
| `GET, PATCH /v1/notifications`                                              | The newest 50, unread per kind. Mark every one of the listed kinds (204)                |
| `POST /v1/notifications/clear`                                              | Delete the read notifications of the listed kinds (204)                                 |
| `PATCH, DELETE /v1/notifications/{notification}`                            | Mark one read or unread, or delete it (204)                                             |

Errors share one shape: `{ "error": { "code", "message", "retry_after_seconds"? } }`; messages
are safe to show to people. The responses the web application answers with itself (invalid
request, signed out, each domain's outage) are exported with the contract
(`ApiError::shared`), so both use the same status and wording. Auth rules are in
[ADR 0005](../decisions/0005-email-code-auth.md) and [ADR 0008](../decisions/0008-usernames-and-passwords.md).
The API trusts `x-dexera-client` (the visitor IP) because only the web Worker can reach it.

## Rate limits

Every route has a limit ([ADR 0016](../decisions/0016-rate-limits.md)). `limits/table.rs` is the
one table: what each allows, why, and what the person reads. `Class` and `Action` are counted in
memory, `Exact` in D1. In `lib.rs`, `api!`
takes the route's policy in brackets and does not compile without it:

| Class       | For                                                      | Counted for |
| ----------- | -------------------------------------------------------- | ----------- |
| `READ`      | Reads of the person's own data or the catalog            | Account     |
| `ASSET`     | Images that then stay cached                             | Account     |
| `STREAM`    | Event streams; also at most 24 open of each, per account | Account     |
| `WRITE`     | Changes                                                  | Account     |
| `POST`      | What others in a room see                                | Account     |
| `EXPENSIVE` | Reads that cost a calculation or a provider              | Account     |
| `AUTH`      | Sign-in, sign-up and codes                               | Network     |
| `ANONYMOUS` | What needs no session                                    | Network     |

`Policy::Exempt` needs a reason and an entry in `tests/limits.rs`. An action that can do harm on its
own adds a row to the table. Make it exact, counted in the statement that does the work, when
passing it matters (money, mail, guesses, what others receive): the store takes a `Window`, counts
from `since()` up to `max()` in its statement, and answers an `Admission`, whose refusal in D1 is
`D1Store::full`; the handler ends with `.admitted(now)?`. Otherwise make it an `Action`, with
`AppState::spend`, before anything is read for it. Both refuse through `Limit::refusal`, which logs
it; keep no copy of a number in a constant. Never count requests by writing rows. Report the real wait. Choose the number
from what a person plausibly does, with room to spare, write the reason beside it, and extend
`heavy_normal_use_meets_no_limit`.

## Watchlists

`GET, PUT /v1/watchlists` reads/replaces the authenticated account's watchlist document;
`GET /v1/watchlists/stream?list=<id>` streams the prices of a saved list every five seconds.
The web proxies
use the same methods under `/api/watchlists`. The Rust `WatchlistStore` port has memory and D1
adapters; migration `0005_watchlists.sql` adds one row per owner, referencing accounts.

A default empty Favorites list is returned without inserting a row. Documents are bounded to
10 lists and 50 unique instruments per list; names are trimmed single-line text of at most 40
characters, unique ignoring case. The first list's ID/name are fixed; custom IDs are canonical
UUIDs. PUT accepts a 32 KiB body, checks newly added instruments against the current catalog,
then atomically inserts only at revision zero or updates the matching owner/revision. Stale
edits return 409. No-op saves do not write or increase the revision. Removing existing markets
does not need the market provider, so an outage/delisting cannot trap them in a list.

Prices use `MarketData::last_prices` in one batch, not tickers' day-range candle requests.
Unavailable prices are omitted, never zero or fabricated. The caller only names a list in its
own account document. No quote refresh writes D1, and no background service is added. A stream
reads its list once and then only checks its session; `watchlists::MAX_READS` and its count of
provider requests end it inside the plan's limits, when its next prices are due, so reopening it
reads the provider no sooner ([plan](../plans/completed/watchlist-stream.md)).

## Configuration

| Name                 | Kind   | Notes                                                                        |
| -------------------- | ------ | ---------------------------------------------------------------------------- |
| `DB`                 | D1     | Database `dexera`; migrations in `apps/api/migrations`                       |
| `MARKET_DB`          | D1     | `dexera-market`, stored market data; `apps/api/market-migrations`            |
| `PICTURES`           | R2     | Bucket `dexera-pictures`; without it picture routes answer 503               |
| `AUTH_SECRET`        | Secret | At least 32 bytes; keys code, client, login and room digests                 |
| `EMAIL_DELIVERY`     | Var    | `resend` in production; `log` only with `DEXERA_ENVIRONMENT=local`           |
| `RESEND_API_KEY`     | Secret | Required for `resend`                                                        |
| `EMAIL_FROM`         | Var    | `Dexera <auth@send.usedexera.com>`                                           |
| `DEXERA_ENVIRONMENT` | Var    | `production` or `local`                                                      |
| `MARKET_DATA`        | Var    | `hyperliquid`, `mock` (local only) or unset; unset answers 503               |
| `MARKET_HISTORY`     | Var    | `lean` (default) or `full`, which waits for the market history plan          |
| `PORTFOLIO_DATA`     | Var    | `mock` (local only, needs `MARKET_DATA`) or unset; unset has no demo wallet  |
| `ASSISTANT`          | Var    | `mock` (local only, needs `MARKET_DATA`) or unset                            |
| `CHAT_SIMULATION`    | Var    | `mock` (local only) or unset; simulated people chat in public rooms          |
| `NEWS`               | Var    | `investinglive`, `mock` (local only) or unset. Unset answers 503             |
| `PAUSE_*`            | Secret | Set to pause scheduled jobs without a deploy (`budget`); unset in normal use |

Each scheduled run is one `budget::Job`. It runs only while its switches (`PAUSE_SCHEDULED_JOBS`
and its own `PAUSE_*`) are off and the ledgers it writes are within the day's budget, which is a
share of what Workers Paid includes over the billing cycle's days (`plan.rs`,
[ADR 0022](../decisions/0022-workers-paid.md)). After it runs, the rows its report says it stored
are added to `write_budget` in `dexera`; a count that cannot be read stops the job. Picture saves
count in the same table (`budget::MeteredPictures`). A new job adds a `Job` variant with its
switch and ledgers, and the rows it adds to `apps/api/tests/write_budget.rs`. Locally, put a
switch in `apps/api/.dev.vars`.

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

Wallet records, market data and the assistant depend on provider ports so a vendor can be added as an adapter
without touching routes or the frontend ([ADR 0006](../decisions/0006-mock-providers.md)).

`market::hyperliquid` is the real market data adapter, used in production and by default
locally ([ADR 0011](../decisions/0011-hyperliquid-market-data.md)). It reaches Hyperliquid's free
public API through a `Transport` port. In the Worker this is `fetch` with an 8 second timeout and an
outbound WebSocket owned by a task of the request that opened it. Tests use recorded replies.
It lists live perpetuals and USDC spot markets with at least $100,000 of daily volume. It caches
the catalog for a minute, mid prices for a second and day ranges for five minutes per isolate,
and validates every reply. Live updates are sent once a second from the socket's `candle` and
`activeAssetCtx` messages. A failed, refused or 60 second silent socket ends the stream with an
error event. `MarketData::quotes` lets the alert job read only what its alerts need: the watched markets'
catalog rows, the mid prices, and the statistics of a kind of market only for its other metrics.
Replies are parsed from text straight into their types. Errors are logged as `hyperliquid_*` events. Run the dev stack offline with
`DEXERA_MARKET_DATA=mock pnpm dev`.

`market::history` stores the catalog and candle history behind the `MarketStore` port, in the
`MARKET_DB` database (D1 adapter in `worker_entry`, memory adapter for tests). The ingester
(`HyperliquidMarket::sync`) runs on the per-minute cron: it stores the catalog every five
minutes and copies closed candles forward from its first run, within 150 weight a run and
the intervals and row budget of `history::HistoryMode` (`MARKET_HISTORY`). `market_state` (one
row) holds the catalog's version, so an isolate reads the catalog again only when it changed, and
whether every pair has a sync record, so a run finds the due copies by index and reads a few
rows. Reads combine
stored candles with Hyperliquid's, and stored candles stand in when Hyperliquid fails. The
daily cron applies the retention to every market (`history::expire`). Without the binding the adapter reads Hyperliquid alone (`market_store_unconfigured`).
Local dev runs no cron; trigger one ingester run with
`curl "http://127.0.0.1:<api port>/cdn-cgi/handler/scheduled?cron=*+*+*+*+*"`, and one alert job
run with `?cron=*/1+*+*+*+*`. The
listing rules and the weight budget are in [ADR 0011](../decisions/0011-hyperliquid-market-data.md).

`intelligence` ingests news ([ADR 0019](../decisions/0019-news-ingestion.md)). A feed is a
`FeedSource` (its descriptor and licence, what it keeps, feed URL, hosts) and `ingest::run` reads
it on the `*/5` cron:
one conditional GET through `SourceTransport` (`worker_entry::feed`), a strict RSS reader, dedup by
id, then the `Classifier`, `ImpactModel` and `Rewriter` stages on at most 10 new stories, saved
with the source's state in one batch (`NewsStore`, D1 adapter in `worker_entry::d1::news`). It
keeps the headline, link, time, byline and section, never the story's text. The daily cron deletes
stories older than 90 days. Trigger a run locally with
`curl "http://127.0.0.1:<api port>/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"`.
`DEXERA_NEWS=mock pnpm dev` reads the simulated wire instead.

Market context ([ADR 0020](../decisions/0020-market-context-sources.md)) takes minutes of the
per-minute market cron (`intelligence::slots`): minute 3 reads the CFTC's financial positioning
report, minute 33 its commodities report (`positioning::ingest`, at most one fetch and two
statements, nothing when no report is due), minutes 13, 23, 43 and 53 compute the next tracked
market's statistics from two candle reads (`stats::ingest`), minutes 8, 18, 28, 38, 48 and 58 read
the next tracked market's funding (`funding::ingest`, at most three requests and two rows), and
minutes 7 and 37 read the ECB's and BoJ's meeting pages (`meetings::ingest`, nothing within a day of
the last read). Every source keeps its state in `intel_sources`. The calendar
(`intelligence::calendar`) and the outlook (`intelligence::outlook`) are computed on read. Trigger a
slot locally with
`curl "http://127.0.0.1:<api port>/cdn-cgi/handler/scheduled?cron=*+*+*+*+*&time=<ms at minute 3, 33, 13, 8 or 7>"`.
`DEXERA_POSITIONING=mock pnpm dev` reads made-up reports instead, and `DEXERA_MEETINGS=mock` made-up
bank pages.

`src/mock` holds the local adapters. They are deterministic functions of a seed and the time:

- `mock::market`: fourteen spot and perpetual instruments on a venue named `Simulated`. Log price is ten octaves of value noise
  (20 seconds to 60 days, amplitude proportional to the square root of the period) plus
  per-second jitter, so any candle at any interval is computed on demand, history agrees with
  the stream, and history starts on 2024-01-01. The stream wakes after each whole second.
- `mock::assistant`: reads candles and the ticker through `MarketData`, picks a topic from the
  question (overview, levels, volatility, news, or a declined buy/sell request, which emits one
  `declined` event with reason `trade_signal` before its text), cites the
  market data and simulated headlines it used, and streams like a model with tools: its plan
  as reasoning, one tool call per piece of evidence with realistic pauses, a short analysis,
  then the cited text in paced deltas. Questions may attach account data by kind
  (`latest_trade`, `open_positions`, `open_orders`, `portfolio`, each at most once). Portfolio,
  positions and latest trade read one snapshot of the account's simulated wallets
  (`SimulatedWallets`), never a real one, and retain its valuation timestamp in their citations.
  Open orders still use the separate hourly `mock::account` simulation, and only once such a wallet
  is connected. Without one the answer says so. Failed reads are explicit and have no fabricated
  fallback.
  Kinds are read for the session owner only; a request cannot name another account.
- `mock::prices`: `DemoPrices`, one per isolate over the configured `MarketData`, for the chat
  simulation. Live quotes of ten perpetuals come from `MarketData::last_prices` at most every five
  seconds (Hyperliquid's override reuses its cached catalog and mid prices). A failed read keeps the
  last good values and reports their time. No provider read per message, no D1 write.
- `mock::news`: a simulated wire, a made-up story every 20 minutes picked from 24 that exercise
  every category and impact channel, the latest 25 as RSS with an ETag, so a run within the same
  20 minutes gets 304.
- `mock::positioning`: made-up weekly positioning reports for every futures market Dexera follows,
  answering the same dataset queries as the CFTC's API, so a run fills and then rests like the real one.
- `mock::meetings`: made-up ECB and BoJ schedule pages in the shape each bank publishes, so a run
  reads and parses them like the real ones. `mock::market` also answers funding history, at the rate
  its tickers show.
- `mock::venue`: the simulated Hyperliquid wallets are read from offline. With `PORTFOLIO_DATA=mock`,
  `LocalVenue` reads the demo wallet's four addresses from it whatever `MARKET_DATA` is: deposits and
  a withdrawal, a larger account, one without history, and one that cannot be read.

`GET /v1/portfolio` answers from the account's linked wallets (`portfolio::snapshot`, from their stored
documents, without asking the venue), or without any an empty
snapshot. It accepts `period=7d|30d|all`, `search`, `side=long|short`, `outcome=all|wins|losses` and
`wallet`, the id of one of the account's wallets; another's answers 404. Defaults are 30 days and no filters. Filters
only affect `filtered_ids` and `filtered_net`. All history means the provider's available
history, not the account's lifetime. Snapshot collections are capped at 366 points, 500 listed trades,
eight assets and eight waterfall movements. Every response has provenance,
UTC valuation time and calculation version. Amounts (2 decimals), prices (8) and quantities (6)
are decimal strings; checked integer arithmetic rejects overflow or invalid normalized records.
USDC counts as one dollar. See [accounting conventions](../product/portfolio.md).

Every market response names its `source` (`hyperliquid`, or `simulated` for the mock). Streams are bounded: a
market stream ends after 600 updates and a reply after 4,000 events, and clients reconnect.
Assistant requests carry at most 20 messages of 2,000 characters; the 256 KiB body limit holds
the largest valid request at the worst JSON encoding. Citation links are passed on only when
they are `https`; the API drops any other. Prices
are display values rounded to the instrument's tick, not accounting amounts.

- `mock::chat`: forty-one simulated people (usernames, time zones, favourite rooms, a voice, and a
  photo, drawn or anime-like avatar, robot, cat or initials) chat around the clock in seven
  public rooms (Lobby, Bitcoin, Ethereum, Solana, Perps, Memecoins, Off topic). Each room's
  time is cut into two-minute scenes; whether a scene holds a conversation, which of about 150
  scripts or 115 one-off lines, who of the regulars awake at that hour takes part, and when each
  line, reply, reaction and typo fix lands are functions of the room, the scene and a seed.
  Prices decide neither what is said nor when. A line that quotes one takes `DemoPrices`' live
  price, read within the last minute, and is left out when there is none. Its quote is kept for
  its typo fix alone, never lent to another line. Simulated people also answer real people in their rooms:
  mentions always, greetings, asset names and questions usually, with replies and reactions.
  Unlike the other mocks it writes what it plays, through `SimulationStore`: its people are
  accounts (addresses at `simulated.dexera.invalid`, no password), its rooms public rooms, its
  lines messages, so people can reply and react to them. Listing rooms seeds them; reading a
  room plays it from where it was last played (at most an hour back) in one D1 batch claimed
  in `chat_simulation`, so concurrent requests never write a line twice. Who is typing is
  computed, not stored. Pictures are fetched once over HTTPS from DiceBear, pravatar and
  RoboHash (constant URLs, checked like uploads, 1.5 seconds each) into R2 when rooms are listed
  and from open streams; a person whose picture cannot be fetched shows initials.
  Every half hour or so one of them advertises a scam: a regular reports and blocks them, and most
  times a simulated moderator deletes it and times them out, and they leave and come back, through
  the moderation stores and the same matrix as real people (`mock/chat/spam.rs`).

To add a provider: implement the trait in a new adapter module, accept a new value for its
setting in `config::MarketProvider` (market data) or `config::Provider`, select it in `worker_entry::state_from`, and add contract tests.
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
message keeps its row with an empty body and clears its market pings so streams can report it. A message may also ping up to `MAX_MARKET_PINGS` (5) listed markets using `$<INSTRUMENT_ID>` (such as `$BTC-PERP`): `post_message` snapshots each listed market's price and 24-hour change via one `MarketData::last_prices` batch and stores them as JSON in `chat_messages.pings` (migration `0012_chat_market_pings.sql`, adding zero extra row reads); `edit_message` preserves existing snapshots for pings still present, drops removed ones and snapshots newly added ones. Unlisted ids or market-data outages never fail chat posts. A message pings a room as `<#room id>`, as in Discord: only the id is stored, so a private room's name never reaches anyone outside it. The API resolves nothing for it (no extra reads); each reader's client names the rooms its directory lists and shows any other as `#no-access`, and a mention notification quotes such a ping as `#room`. A new message notifies the
people it mentions who can read the room ([notifications](#notifications)). Replies name a message in
the same room; anyone who can open a room adds reactions from a fixed set of eight. Every change
gives the message the room's next revision (replies to an edited or deleted message get one
too, only the 50 newest for an edit, so their preview updates). A room's stream reads the room's latest revision in one indexed row, every second
while something happens and every two seconds otherwise, and who else is typing with it (every
other read while nobody is). It runs the full message query only when the revision moved past the
client's. Typing marks last 6 seconds (clients
renew them) and list people in the order they started, so renewing never reorders them. The
room streams use one polling loop (`sse::polling`): a heartbeat on the first quiet
read and every 15 seconds after, and as often (from the first read) a check that it may go on, here that its session is still live and the person can still open the
room; it ends then, or at the session's expiry, so signing out or deleting the room stops it
within 15 seconds. Every stream runs under an `auth::stream::StreamSession`, which authenticates
it, checks its session and runs its queries through one budget (`sse::Budget`, at most
`sse::QUERIES`, Dexera's own bound far under the 1,000 an invocation Workers Paid allows, so a
stream's CPU stays small); clients reopen it at once from where it was. A new
query goes through `session.query`, and raises `queries` in the stream's `RHYTHM` when one read can
make it. What the plan allows and the budgets are in `plan.rs`. The daily cron deletes join
attempts past their window and lapsed typing marks. The
design and its limits are in [the chat plan](../plans/completed/chat-rooms.md).

## Alerts

`alerts` serves alerts over the `AlertStore` port (D1 in the Worker, memory in tests) and
records each trigger as a [notification](#notifications). It is configured with the auth
services; without it the routes answer 503 in alerts' words, and creating, restarting and
editing also need market data. Checks answer without it, so notifications still arrive; the
job then does not run. Every store operation names the owner, so another
account's alert answers 404 like an unknown id. An alert watches a ticker value (`price`, `change_24h` in percent, `volume_24h`
in the base asset, and on perpetuals `funding_rate` in percent of one hour and `open_interest` in USD
at the mark price) against a level with a condition (`crossing`, `crossing_up`,
`crossing_down`, `above`, `below`) and fires `once` (then `triggered`) or `every_time` (at most
once a minute: a move that would fire it again within the minute is held back, its side left
as it was, so it fires once the minute is up if the value is still there), until an optional expiration at most 365 days ahead. `AlertMetric::rule` is the one table of which
markets each metric is watched on and which levels it takes (an amount above zero up to a trillion,
a change from -100% to 10,000%, a funding rate from -10% to 10%); requests are checked against it
and the contract exports it as `x-dexera.alert_metrics`. A funding or open interest alert on a spot
market is refused with 400 `unsupported_alert_metric` before any market read; on a perpetual whose
venue briefly stops reporting them, the alert stays armed and waits for a value. Messages are trimmed, one
line, at most 200 characters. An account keeps at most 100 alerts, counted in the insert.

Each alert stores the side of its level the value was last seen on. Crossings are armed from
the current side, read from the ticker when the alert is created, edited or restarted; greater
and less than start without a side, so a value already past the level fires at once. A value
equal to the level keeps the previous side. `evaluate` is a pure function of the alert, the
value and the time, tested natively. Saving an edit restarts the alert: it writes only the
definition and what arming sets (`AlertStore::edit_alert`, which also sets `armed_at`), so a
trigger the job records meanwhile keeps its place in the history, and it moves the revision past
the job's pending write. Restarting writes through `restart_alerts` with the revision it read, so an alert edited
meanwhile keeps the edit; restarting one whose expiration passed answers 409 `alert_expired`. Lists report `expired` as soon as an expiration
passes, before the job records it.

The bulk routes take an `AlertSelection` of 1 to 100 ids (repeats count once; an empty, longer
or malformed list is 400) and ignore ids of no alert of the person's. `POST /v1/alerts/restart`
reads the person's alerts, leaves running ones and those past their expiration as they are,
reads each instrument's ticker once, and only then writes every restart in one D1 statement
(`AlertStore::restart_alerts`), each requiring the revision its side was computed from, so a
market data outage changes nothing and an alert edited meanwhile keeps the edit. An alert on an
instrument that is no longer listed stays stopped. It answers with every listed alert of the
person's as it now stands. `POST /v1/alerts/delete` deletes the listed alerts in one statement
(`AlertStore::delete_alerts`); their notifications stay without them, and since it answers 204
whatever it matched, D1's change count (which includes the `ON DELETE SET NULL` rows) is never
read. Both are static paths, which the router matches before `/v1/alerts/{alert}`.

The alert job (`alerts::job`, [ADR 0023](../decisions/0023-alerts-every-minute.md)) evaluates
every armed alert of every account once a minute, in an invocation of its own
(`budget::ALERTS_CRON`, `*/1 * * * *`). It reads the armed alerts grouped by market, metric and
side from a covering index (`AlertStore::armed_groups`), those markets in one read
(`MarketData::quotes`: a price alone for price alerts, the ticker for the other metrics),
and the last `RANGE_MINUTES` closed 1m candles of at most `MAX_RANGE_READS` markets, one request
each, those whose nearest price level is closest to the price. It then reads only the alerts whose
state may change (`AlertStore::due`): a level those minutes reached on the side the alert could
cross to, an expiry, or no side yet on a market and metric with a value; alerts with no side and
no expiry come last, so ones that cannot change never fill a run. A quiet stretch reads no alert
row. `alerts::rules::evaluate_minute` walks each price alert through the far extreme of the minutes that opened
after it was last written (and after an every-time alert's cooldown), then the current price, so a
spike that crosses and comes back fires at its extreme, and an alert a run could not write fires
on the next from the minute it missed. Other markets' price alerts and the metrics with no high or
low use the current value. A run writes at most `MAX_WRITES` alerts, the ones that fired first; the
rest wait a minute. With no ticker at all the run writes expiries alone (`alert_job_blind`); with
prices but no statistics it evaluates the price alerts and logs `alert_job_tickers_blind`; a
ticker that cannot be read, or an instrument no longer listed, holds back only its own alerts. A write (`AlertStore::update_alert`,
which writes only the evaluation state) requires the revision it was computed from, and the
notification is inserted in the same batch only if the alert carries that write's claim, so two
runs, or a run and an edit, record a trigger once. A row the job cannot read is skipped and logged
(`d1_unreadable` with `operation` `due_alerts` or `armed_groups`) rather than stopping every account's alerts. Its rows count against the
`dexera-alerts` ledger and `PAUSE_ALERTS` stops it.

A tab checks `GET /v1/alerts/changes` with the version it last saw and its notification cursor
(`after`): every `VISIBLE_CHECK` (15 s) while visible, every `HIDDEN_CHECK` (60 s) while hidden,
and at once on focus or visibility. The account's `accounts.alert_version` moves with every change
to an alert and every notification, in its own transaction (a trigger for notifications,
`MOVE_ALERT_VERSION` for alerts: a new write to `alerts` must move it too). A quiet check reads that
one row and answers the version alone; a moved one also answers the alerts and up to
`CHECK_BATCH` notifications after the cursor, with `more` when others wait. The check evaluates
nothing and writes nothing. The statements the checks, streams, the alert job and the ingester
repeat are in `sql.rs`, exported with their pace and the plan's limit (`plan::manifest`) as
`contracts/reads.json`; `tests/harness/stream-reads.test.mjs` runs those and fails when one reads
more rows, or a trigger writes more, than its budget ([plan](../plans/completed/stream-reads.md)).
Notifications copy the alert's definition and the triggering value, so they read the same after
the alert is edited or deleted (`alert_id` is then null). See
[the plan](../plans/completed/alerts.md).

## Notifications

`notifications` owns the notification center: the records, the `NotificationStore` port that
lists, marks and deletes them (D1 in the Worker, memory in tests; without it the routes answer
503 in its words) and the routes. Two domains write into its one `notifications` table
(migration `0004`), each in the transaction of the change that causes it: an alert's trigger
(`AlertStore::update_alert`) and a chat message's mentions (`ChatStore::insert_message_within`
and the simulation's `play`), plus the delisting notices the ingester's cron stores for running
alerts on a market that was delisted (`AlertStore::notify_delisted`). A delisting is its own
kind, `delisting`: it copies the alert's definition like an `alert` notification but has no
`value`, so the contract states each shape exactly (`AlertNotification` always carries the
triggering value, `DelistingNotification` never does) and the rows need no column beyond
migration `0004`'s. Inside the API both are `Notice::Alert`, told apart by `AlertCause`.
Every kind shares one increasing sequence of ids, so a tab's alert
check, which reads new notifications with the alerts in its one batch, brings every kind to every
open tab; it resumes after `after`, a notification id, or from the start without one. Stored
kinds are `notifications::store::NotificationKind`, bound into its SQL rather than written
there; reads select only the kinds this version knows, so a row of a newer kind is passed over
rather than stalling a stream's cursor or filling a page. On the wire `Notification` is a union told apart by `kind` (`AlertNotification`,
`MentionNotification`, `DelistingNotification`; an OpenAPI discriminator, compiled into the validators), and the list
counts unread notifications of each kind over all of the owner's. Which kinds a person sees is
the client's choice, so marking all read (`PATCH /v1/notifications`, a `NotificationKindsUpdate`)
and clearing the read ones (`POST /v1/notifications/clear`, a `NotificationKinds`) name the
kinds they act on: one or two, repeats counting once; kinds the person turned off stay as they
are. Every operation names the owner, and the daily cron deletes notifications
older than 30 days.

A new message mentions someone with `@username`: an `@` at the start or after a character that
is not a letter, digit or underscore, then 3 to 20 letters, digits or underscores, ended by such
a character or the end (`chat::Mentions`). Names match usernames ignoring case, as they are
unique; at most 10 distinct names per message count, and later ones are ignored. Each mentioned
account that can read the room (any account for a public room; its owner or a member for a
private one, the rule of `accessible_room`), other than the author, gets one notification. It
copies the room's name, the author's name (`chat::author_name`) and picture id and the message
as one line of at most 140 characters, so it reads the same later; a picture the author has
since replaced is no longer served. The D1 adapter stores the mentions in the message's batch,
finding the message it just inserted by room, author, time and text, and stores none for a
message that already has some. Edits do not notify. Deleting the message deletes its mentions
in the same batch, and deleting a room deletes every mention in it (foreign key cascade). The
memory adapters share one `MemoryNotificationStore`, so tests see the same behavior.

## Accounts and pictures

Sign up checks the username, then the emailed code, then stores the account; a code signs in only
to an existing account. Sign up also stores an Argon2id hash of the password, and password sign in
counts each attempt per username or address and per client before checking it (10 and 30 per 15
minutes, `password_attempts`; the daily cron removes old rows). It starts its session only while the
hash it checked is still the account's. See [ADR 0008](../decisions/0008-usernames-and-passwords.md).
`auth::password::PASSWORDS_ENABLED` can turn passwords off again
([ADR 0012](../decisions/0012-passwords-off-on-free-plan.md)): nothing is then hashed, and sign up
with a password, password sign in and the password settings answer 403 `passwords_off`.

`auth::account_password` sets or changes the session's password
([ADR 0024](../decisions/0024-passwords-back-on.md)). The proof is the current password or a fresh
emailed code, and only a code sets a first one (403 `email_code_required` otherwise). Ten tries per
account in 15 minutes (`Exact::ChangePassword`), apart from sign in's. One D1 batch stores the hash,
spends the code, ends every session of the account and starts the request's replacement, and does
nothing unless the session is live, the hash is the one checked and the code is unspent; a lost race
answers 409 `password_changed`.

`avatar` stores profile pictures in R2 through the `PictureStore` port (`avatars/<id>`, memory in
tests) and keeps which picture an account shows in `accounts.avatar_id`. An upload writes the new
object, points the account at it, then deletes the replaced one; a picture no account shows is
never served. Bytes are sniffed on upload and again when served
([ADR 0009](../decisions/0009-r2-profile-pictures.md)). The settings page uses them;
the web app does not offer uploads yet.

## Schema changes

Add a numbered SQL file to `apps/api/migrations` (or `apps/api/market-migrations` for the
`MARKET_DB` market database); never edit an applied one. The runner applies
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
3. Review `contracts/openapi.json`, `contracts/settings.json`, `contracts/reads.json` and the files in
   `packages/api-client/src/generated/`.
4. Add contract/behavior tests, then run `pnpm check`.

`packages/api-client` validates responses before returning typed data and exports guards for
request bodies and session tokens. Every component schema gets a TypeScript type and a
validator; validators are compiled to standalone code at generation time because Workers forbid
runtime code generation. `generated/contract.ts` also holds `API_ENUMS` (every enum's values),
`API_LIMITS`, `API_ALERT_METRICS` (each alert metric's markets and level bounds) and `API_ERRORS`
from the document's `x-dexera` extension. CI regenerates in memory
and detects drift.

Future monetary values need explicit decimal units and rounding; UTC time, calculation versions,
dataset references and idempotency must be decided before implementing financial behavior.
