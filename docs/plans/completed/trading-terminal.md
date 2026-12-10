# Trading terminal

Owner: Dexera maintainers | Reviewed: 2026-12-10

## Objective

From the owner's request on 2026-10-09: build the first dashboard item, the trading terminal,
inside a dashboard with a sidebar (`/dashboard/terminal`).
The main component is a trading chart (TradingView Lightweight Charts at first, Dexera's own
since 2026-10-11); beside it is a container of tabs, each a component, the first being an AI chat. The
backend answers and streams mock data, and everything in the frontend is wired to it. The mock
system must be fast, efficient and able to mock every route and later connected service.

Out of scope: real market data, news or model providers, orders, wallets, drawings and
indicators (since added by the [own chart](../completed/own-chart.md)), per-account limits and entitlements
for the assistant.

## Decisions

- Mocks are adapters behind provider traits inside the Rust API, selected per domain and
  refused outside local development, rather than a separate mock backend or browser mocks
  ([ADR 0006](../../decisions/0006-mock-providers.md)).
- Mock data is a pure function of a seed and the time, so it needs no storage, agrees between
  history and stream, and costs constant time per price.
- Live data and replies are server-sent events; Next passes the API's stream through and the
  browser validates each event with the generated guards. WebSockets would not pass through
  Next route handlers or need Durable Objects.
- Lightweight Charts sat behind Dexera's own `TradingChart` props
  ([ADR 0007](../../decisions/0007-interim-chart-library.md)); since 2026-10-11 Dexera's own
  canvas chart replaces it ([ADR 0010](../../decisions/0010-own-chart.md), [plan](../completed/own-chart.md)).
- The dashboard is signed-in only: pages redirect to `/login?next=<path>` on the server, the
  layout falls back to a client redirect with the current URL, and sign in returns to `next`
  (dashboard paths only, so it is not an open redirect). The market and assistant routes
  require a session in Rust, so the data is not public while the page is gated. Next 16's
  `proxy` was not used: it runs on Node, which OpenNext supports only experimentally on Workers.
- Assistant attachments (owner's request, 2026-10-09) send only the kind of account data; the
  API reads it for the session's account, so the browser can neither forge holdings nor name
  another account. With no account service yet, the mock assistant simulates the data
  (`mock::account`) rather than adding a port before a real provider exists.
- The assistant is named Era (owner's request, 2026-10-09), and the UI uses the name wherever it
  said "the assistant". Attachments sit inside the question's text as chips (owner's request),
  so the composer's text is a contenteditable field rather than a textarea.

## Acceptance criteria

- [x] `GET /v1/market/instruments`, `/v1/market/candles` and `/v1/market/stream`, and
      `POST /v1/assistant/replies`, in the Rust contract with generated TS types and validators.
- [x] Mock market data and mock assistant behind `MarketData` and `Assistant`; `MARKET_DATA` and
      `ASSISTANT` settings refuse `mock` outside local; unset providers answer 503.
- [x] Signed-out visitors are sent to `/login` and returned to the page after signing in;
      `/sign-in` redirects to `/login`; market routes answer 401 without a session.
- [x] The terminal is the first section of a dashboard with a collapsible sidebar (phone: top
      bar and navigation drawer), at `/dashboard/terminal`; `/dashboard` redirects to it.
- [x] `/dashboard/terminal` shows the chart with live updates, interval and market switching kept in the
      URL, older history loading on scroll, and a badge while the stream reconnects.
- [x] Tabbed tool panel; the assistant tab streams cited answers, shows each `[n]`'s source in a hover card,
      declines buy or sell requests, can be stopped, and asks signed-out visitors to sign in.
- [x] The assistant streams reasoning and tool calls before citations and text; the chat shows
      Era's animated avatar (a bloub port) acting out each step, a Rare UI status line (thinking,
      researching, writing, answered, declined, stopped, paused by a limit, failed), its
      reasoning, a Rare UI sources panel, then the streamed answer with its time, copy and retry; a
      new conversation clears the chat, and the send button stops a streaming reply.
- [x] The composer's plus opens a menu of account data (latest trade, open positions, open
      orders, portfolio); each goes into the text as a chip in its kind's hue, stays in place on
      the sent message,
      the API reads them for the signed-in account, and the reply reads and cites each one.
- [x] Market search: the market button (asset logo, Cmd K hint) opens a search over the
      catalog filtered by type (Arc command palette in a dialog, gooey nav filter, Cmd or Ctrl
      plus K); prices roll (Rare UI counter); tool panel tabs and sidebar sections use Rare
      UI's gooey nav and bounce sidebar; candles are green and red.
- [x] Failure states: unknown instrument, invalid queries, missing session, cross-site posts,
      provider outage (503 with retry), stream drops (backoff and catch-up).
- [x] Desktop and phone smoke tests of the terminal.
- [x] A real market data provider as a new adapter: Hyperliquid (#172,
      [ADR 0011](../../decisions/0011-hyperliquid-market-data.md)).
- [x] A real news source and model, each a new adapter: overtaken. News is ingested from
      investingLive since #220 ([ADR 0019](../../decisions/0019-news-ingestion.md)). Era's model and a
      model that rewrites news are owner decisions in [open decisions](../../decisions/open.md) (AI
      provider and context policy, rewriting news with a model), not this plan's work.

## Evidence (2026-10-09)

| Command                           | Result                                                          |
| --------------------------------- | --------------------------------------------------------------- |
| `cargo test --workspace --locked` | Passed, including 7 market and 5 assistant integration tests    |
| `pnpm lint:rust`                  | Passed for native and `wasm32-unknown-unknown`                  |
| `pnpm contracts:generate`         | Regenerated OpenAPI, TS types and validators                    |
| `pnpm test:client`                | 13 passed (candles, error pass-through, SSE parsing, assistant) |
| `pnpm build`                      | Passed; dashboard routes and four new route handlers built      |
| `pnpm smoke`                      | 32 passed on desktop and phone, including six terminal tests    |
| `pnpm dev` and a browser          | Chart, 1 Hz stream through Next, sign in, streamed cited reply  |
| `curl` on the production stack    | Assistant stream ends cleanly (`Connection ... left intact`)    |

Chromium reports `ERR_ABORTED` for any fetch body read with `getReader()`, even one read to the
end (confirmed with a probe comparing `text()` and `getReader()`), so the smoke fixture exempts
the event stream routes from its failed-request check and the tests assert their content.

## Closed (2026-12-10)

Closed with its last criterion overtaken. The terminal merged in #133, Hyperliquid market data in
#172 ([ADR 0011](../../decisions/0011-hyperliquid-market-data.md)) and news ingestion in #220
([ADR 0019](../../decisions/0019-news-ingestion.md)). Era still answers from the local mock: choosing
its model is the open decision on the AI provider and context policy, and rewriting news with a
model waits on a source's consent, both in [open decisions](../../decisions/open.md). A plan starts
when the owner settles them. CI run 46334988671 on `af5de04` (full scope) and Deploy run 46335381373
passed, and CI run 48481011473 on `f30ce44` passed.

## Remaining risks

- The assistant and market routes have rate limits per account, counted per isolate
  ([ADR 0016](../../decisions/0016-rate-limits.md)), and no entitlement.
- History pages accumulate in memory during a long session.
- Era's avatar ports bloub, which recreates the x.ai bot avatar's motion design. bloub's MIT
  licence covers its code, not the design; the blue hexagon, forward gaze and Dexera's own
  states move it away from the original, but a release should confirm the likeness is acceptable.
- Attached account data is simulated. A real assistant needs an account service (trades,
  positions, orders, balances) behind a port before attachments carry real holdings.
