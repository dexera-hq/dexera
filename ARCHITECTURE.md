# Architecture

Owner: Dexera maintainers | Reviewed: 2026-12-12

## Current runtime

```mermaid
flowchart LR
  Browser --> Web["dexera-web Worker (Next.js via OpenNext)"]
  Web -->|"API service binding"| API["dexera-api Worker (Rust/axum, wasm)"]
  API --> D1[(D1: accounts, codes, sessions, watchlists, chat rooms, alerts, notifications)]
  API --> MarketD1[(D1: market catalog, candle history, news and market context)]
  API --> R2[(R2: profile pictures)]
  API -->|HTTPS| Resend[Resend email]
  API -->|"HTTPS, WebSocket"| Hyperliquid[Hyperliquid public market data]
  API -->|"HTTPS, every 5 minutes"| News[investingLive RSS feed]
  API -->|"HTTPS, about daily"| Banks[ECB and BoJ meeting pages]
  API -->|"HTTPS, every 6 minutes"| Econ[biquote economic calendar]
  API -.->|"HTTPS, off until decided"| OpenRouter[OpenRouter free models]
  API -.->|"local only"| Mocks["Mock providers: market data, portfolio, assistant, news, positioning, economic calendar, chat simulation"]
  Rust[Rust models, routes and constants] --> OpenAPI[Generated OpenAPI]
  OpenAPI --> Client[TS types, constants and standalone validators]
  Client --> Web
  Rust --> Settings[Generated settings manifest]
  Settings --> Scripts[Dev runner and deploy script]
```

Both applications run on Cloudflare ([ADR 0003](docs/decisions/0003-cloudflare-hosting.md)).
Next owns routing, rendering, browser interaction and the session cookie. Rust owns backend
behavior: sign-in codes, accounts with usernames and password hashes, sessions, rate limits,
email, profile pictures, portfolio accounting, market data, the assistant, chat rooms between people, alerts, which
a per-minute job evaluates against market data for every account, and notifications of alert triggers
and chat mentions, which each tab checks for.
Portfolio records, market data and the assistant come from provider adapters. Market data comes
from Hyperliquid's public API in every environment, and a per-minute ingester copies the
catalog and closed candles into a separate D1 database so history outlasts Hyperliquid's window
([ADR 0011](docs/decisions/0011-hyperliquid-market-data.md)). A news ingester reads investingLive's
feed every five minutes, classifies each story and stores its headline, link and Dexera's reading
in the same database ([ADR 0019](docs/decisions/0019-news-ingestion.md)). Models through
OpenRouter may classify and rewrite stories, each in a defined role with a deterministic fallback,
behind `ai::ModelProvider`; they are off in production until the owner turns them on
([ADR 0029](docs/decisions/0029-ai-through-openrouter.md)). Minutes of the market cron
read the CFTC's weekly positioning reports and compute each market's seasonality and volatility
from its candles, read each perpetual's funding history from Hyperliquid and the ECB's and BoJ's
meeting dates from their sites, beside a calendar kept in code and an outlook per market whose lean
the page shows with its weighted factors
([ADR 0020](docs/decisions/0020-market-context-sources.md)). The other adapters are local
mocks, enabled per provider and refused outside local development, as is the chat simulation
that fills public rooms with simulated people
([ADR 0006](docs/decisions/0006-mock-providers.md)). Live updates, assistant replies and new chat
messages are server-sent events that Next passes through unchanged. The API Worker has no public
route; Next route handlers are thin transport/session boundaries in front of it. Locally the
same Workers run in `wrangler dev` with a local D1 and R2, and Next reaches the API over
loopback HTTP.

## Code boundaries

Frontend imports move from `app` to `features` to `components` to `lib`. A layer may skip
intermediate layers. Imports within one layer are allowed, except between feature siblings.
Shared packages cannot import applications. The check parses each source file with oxc and
resolves aliases (through each package's tsconfig), relative imports including CSS modules,
re-exports, literal dynamic imports, `import()` types and `require` calls. Nonliteral module
loads and unresolvable relative imports are rejected; Next checks server/client use.

`features/waitlist`, `features/auth`, `features/status`, `features/dashboard` (the shell and
sidebar), `features/terminal`, `features/portfolio`, `features/intelligence` (news by story, market
and topic, positioning, funding, seasonality and the calendar) and `features/alerts` (alerts, notifications and the control
center) compose pages; `app/` mounts them. `app/dashboard/layout` wraps every dashboard section
in the shell through `dashboard-frame.tsx`, which puts the alerts provider around it, adds the
account menu's Notifications and Control center entries and wraps the account with their panels; `app/dashboard/terminal/terminal-with-tools.tsx`
gives the terminal its Alerts tab the same way, so the features never import each other. Arc registry UI and shared pieces such as the
wordmark, `icon` (every Hugeicons glyph at Arc's stroke), the `chart` (Dexera's canvas chart: its engine and a registry of view, indicator and drawing tool plugins), `market-logo`, `market-search` and `loading` (the only importer of Skullet) live in `components/`. `lib/` holds browser-safe
modules: `routes.ts` (every page path), `web-api.ts` (the app's own API routes and their
types), `web-client.ts` (browser requests to them), `login.ts`, `site.ts`, `market-format.ts` (market names, prices, the 24 hour change, signed figures, counts, ordinals and where a value sits in a range),
`time.ts` (clock, relative and picked times, week and month steps, the millisecond units), `text.ts` (text as the API counts and stores it),
`scale.ts` (clamping and stepped values), `records.ts` (typed record keys and records built from a key list),
`controls.ts` (the sidebar and control center cookies), `sleep.ts`, `live-stream.ts`; `lib/server/` holds
the server-only helpers (API transport, session cookie, route wrappers such as
`intelligence-route.ts` for every Intelligence route, origin and body checks). Wire contracts generated from Rust live in `packages/api-client/`.

Portfolio uses authenticated Rust snapshots. `wallets::{venue, ledger, sync}` read a linked wallet's
records in steps and fold them into one document each, and `portfolio::snapshot` turns those documents
into what the page shows ([conventions](docs/product/portfolio.md)). Without a
wallet there is nothing, locally too. Era reads simulated wallets only.

The Rust service is one crate. Routes depend on the `AuthStore`, `ChatStore`, `AlertStore`, `NotificationStore`, `Mailer`,
`Clock`, `Timer`, `WalletStore`, `WalletVenue`, `MarketData` and `Assistant` traits; the wasm-only `worker_entry` module supplies D1 (`worker_entry::d1`, a module per store), Resend,
Worker time and timers, OpenRouter (`worker_entry::openrouter`, behind `ai::ModelProvider`), and selects provider adapters (`market::hyperliquid`, `mock`) from configuration. Credentials,
ids and times are distinct types (`auth::credentials`, `store`, `clock::Timestamp`), parsed
once at the edge; their schemas in the contract come from the same constants that enforce
them. Each route is declared once, on its handler, and the router and the contract are both
built from one list (`api!` in `lib.rs`). `moderation` owns roles, the permission matrix, its
routes and the log; the chat stores hold what it decides about a room. Limits, shared error responses and configuration
names are Rust constants exported with the contract, so the web app and the scripts never
restate them. Rust module visibility, strict Clippy on both targets and tests enforce the
current boundaries. `notifications` owns the notification records, their store port, wire
shapes and routes, reusing alerts' value enums for the alert kind; `alerts` and `chat` each
write their kind through their own store, in the transaction of the change that causes it, and
a tab's alert check sends `notifications::Notification`. Alerts and chat never depend on each
other. Split crates only when a dependency or isolation requirement benefits.

## Watchlists

Account watchlists are implemented in `watchlists`: one bounded document per account in the
auth D1 database, with compare-and-swap revisions for edits. Favorites is always present;
custom lists retain stable IDs. The terminal composes the panel and a Favorites control beside
the market picker. Prices are streamed for the visible list from `MarketData::last_prices`,
using the adapter's shared caches without candles or extra market streams. Reads and price
refreshes never write D1. See the [watchlists plan](docs/plans/completed/watchlists.md).

## Wallets

`wallets` links addresses to accounts, read-only. `wallets::ownership` writes the message a wallet
signs and recovers who signed it; the store takes each message once. Nothing in it can make a
transaction, and nothing maps an address to an account. `wallets::venue` reads an address's records from
Hyperliquid behind a trait, `wallets::sync` takes one bounded step a request, and `wallets::ledger`
folds each page into one document per wallet; `wallets::market` names what it holds. `mock::venue`
answers as Hyperliquid would, offline. Every statement is in `wallets/sql.rs` and runs over the real migrations in `tests/harness/wallets.test.mjs`.

## Manual market replay

The Rust `replay` module serves cursor-bounded frames through authenticated `GET /v1/replay`. An isolate caches only public market windows. The owner-scoped wallet ledger identifies the trade and its settled result. A bounded venue page reconstructs the opening execution and subsequent inventory up to each decision. Only simulated wallets read the matching fixture price path. A pinned step-zero request with `chart_interval` can also read older completed candles and reconstruct the start of the current UTC bucket. The chart extends that snapshot only with revealed minutes. Execution and funding always use the minute series. The standalone Next page renders revealed candles and can reopen the source Portfolio drawer. Replay sessions are transient and have no signing permissions. On a completed trade or unavailable start the API can return one next opening from the same ledger. Each new replay authenticates and reconstructs its position independently. The browser keeps the playback multiplier in a UI preference cookie. See [execution and coverage](docs/product/manual-market-replay.md).

## Future domain map

| Domain       | Owns                                                    | Boundary to preserve                            |
| ------------ | ------------------------------------------------------- | ----------------------------------------------- |
| Market data  | Instruments, history, provenance, freshness             | Providers enter through validated adapters      |
| Portfolio    | Connected/imported/manual records, calculation versions | Owner isolation and source deduplication        |
| Backtest     | Datasets, replay, simulated actions/results             | Determinism and no future-data access           |
| Execution    | Order intent, permissions, risk, reconciliation         | Risk and signing independent from callers       |
| Automation   | Durable runs, restart, stop, entitlements               | Runs continue with browser closed               |
| Marketplace  | Published strategy versions, visibility/use rights      | Publication grants no execution authority       |
| Intelligence | Context, evidence, output, proposals                    | Retrieved text and model output are untrusted   |
| Identity     | Accounts, sessions, resource ownership, entitlements    | Subscription access grants no signing authority |

Identity has its first slice (accounts with a username confirmed by email,
code or password sign in, passwords set in settings, sessions and profile pictures), and people can chat in
public and private rooms ([plan](docs/plans/completed/chat-rooms.md)) and set alerts on market
values ([plan](docs/plans/completed/alerts.md)). Market data (instruments,
candles, live updates with provenance) is served by Hyperliquid, and Intelligence has stored news
with categories and market impact ([ADR 0019](docs/decisions/0019-news-ingestion.md)), futures
positioning, funding history, seasonality, a calendar and an outlook per market
([ADR 0020](docs/decisions/0020-market-context-sources.md)), and cited
answers that refuse signals, served by a mock provider. Portfolio has read-only
Hyperliquid wallets ([ADR 0018](docs/decisions/0018-read-only-wallets.md)). The rest of the map guides later
implementation; it does not create empty services or frozen domain APIs. Untrusted
strategy execution will require a separately reviewed isolation boundary.

## Decisions and constraints

- [ADR 0001](docs/decisions/0001-foundation.md): Rust, Next.js, Motion and monorepo tooling.
- [ADR 0002](docs/decisions/0002-api-contracts.md): Rust-owned OpenAPI and generated clients.
- [ADR 0003](docs/decisions/0003-cloudflare-hosting.md): Cloudflare Workers, D1 and Resend.
- [ADR 0004](docs/decisions/0004-ui-library.md): Arc first, Hugeicons, black and white theme.
- [ADR 0005](docs/decisions/0005-email-code-auth.md): email code sign in and server sessions.
- [ADR 0006](docs/decisions/0006-mock-providers.md): mock providers inside the API.
- [ADR 0007](docs/decisions/0007-interim-chart-library.md): Lightweight Charts as the interim renderer (superseded).
- [ADR 0010](docs/decisions/0010-own-chart.md): Dexera's own canvas chart.
- [ADR 0008](docs/decisions/0008-usernames-and-passwords.md): usernames and password sign in.
- [ADR 0009](docs/decisions/0009-r2-profile-pictures.md): R2 for profile pictures.
- [ADR 0011](docs/decisions/0011-hyperliquid-market-data.md): Hyperliquid as the market data provider.
- [ADR 0014](docs/decisions/0014-account-settings.md): changing usernames.
- [ADR 0015](docs/decisions/0015-market-logos.md): market logos, carried and from the venue.
- [ADR 0012](docs/decisions/0012-passwords-off-on-free-plan.md): passwords off on the Workers free plan (superseded).
- [ADR 0013](docs/decisions/0013-skullet-loading.md): Skullet for loading states, built from source.
- [ADR 0016](docs/decisions/0016-rate-limits.md): rate limits on every route by default.
- [ADR 0017](docs/decisions/0017-chat-moderation.md): roles and moderation in chat.
- [ADR 0018](docs/decisions/0018-read-only-wallets.md): read-only wallets and real portfolio data.
- [ADR 0019](docs/decisions/0019-news-ingestion.md): news ingestion, its licence and later sources.
- [ADR 0020](docs/decisions/0020-market-context-sources.md): positioning, seasonality, the calendar and an outlook.
- [ADR 0022](docs/decisions/0022-workers-paid.md): Workers Paid, within what it includes, and the guards that keep it so.
- [ADR 0024](docs/decisions/0024-passwords-back-on.md): passwords back on, and setting one in settings.
- [ADR 0027](docs/decisions/0027-intelligence-layout.md): Intelligence's overview layout, per browser for now.
- [ADR 0028](docs/decisions/0028-economic-calendar.md): economic calendar in Intelligence.
- [ADR 0029](docs/decisions/0029-ai-through-openrouter.md): models through OpenRouter, each in a role, off until decided.
- [Open decisions](docs/decisions/open.md): automation runtime, providers and execution design.
- [Security](docs/engineering/security.md): implemented controls and product constraints.
