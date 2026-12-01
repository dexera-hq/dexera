# ADR 0006: Mock providers inside the API

Owner: Dexera maintainers | Reviewed: 2026-10-09

Status: accepted on 2026-10-09 for the trading terminal.

## Context

The terminal needs market data, live updates and an assistant before any provider (market data
vendor, news ingestion, model) is chosen. The owner asked for a fast, efficient mock of every
route and future connected service, with the frontend wired to the real backend, and asked
whether a separate mock backend would be better.

## Decision

Mocks are adapters behind the API's provider ports, not a separate service. Each domain that
depends on an outside provider defines a trait (`market::MarketData`, `assistant::Assistant`)
and its routes depend only on that trait. `apps/api/src/mock` implements the traits; a real
adapter will implement the same trait later.

- Selected per domain by Worker variables: `MARKET_DATA=mock`, `ASSISTANT=mock`. The API refuses
  a mock unless `DEXERA_ENVIRONMENT=local`, as it already does for the log mailer. An unset
  provider makes that domain answer 503 while the rest of the API works.
- Stateless and deterministic: every price, candle, headline and reply is a pure function of a
  seed and the time. Any isolate or test computes the same history and live stream with no
  storage, history always agrees with what the stream showed, and each request is cheap
  (constant time per price, at most 60 samples per candle).
- Paced streams use a `Timer` port: `setTimeout` in the Worker, a stepping clock in tests, so
  stream tests run instantly and deterministically.
- The mock assistant streams the same event shapes a model with tools would: reasoning, tool
  calls and their results, citations, then text, so the interface is built against the real
  integration's rhythm.
- Mock data says what it is: responses carry `source: "simulated"` and citations name simulated
  sources. The terminal shows no badge for it, since mocks run only locally.
- Auth and storage are not mocked; mocked routes still require a real session: local development uses the real routes on a local D1 and
  the log mailer.

## Alternatives

- A separate mock server (Node, Prism, MSW): duplicates the contract outside Rust, skips the
  real routes, validation and auth, adds a process, and drifts from the Rust behavior.
- Mocking in the browser (MSW): the frontend would not be wired to the backend at all.
- Recorded fixtures: large files that go stale and cannot produce a live stream or any range.

## Consequences

The router, contracts, validation, auth and web transport run unchanged against mocks, and the
same mocks back the Rust integration tests. Mock code ships in the Worker bundle but cannot be
enabled in production by configuration. Adding a provider means a new adapter and a new value
for its setting; routes and the frontend do not change. A domain with no provider in
production returns 503 until one is chosen ([open decisions](open.md)).

## Amendment (2026-11-28): Hyperliquid market data

[ADR 0011](0011-hyperliquid-market-data.md) adds the first real adapter: `MARKET_DATA=hyperliquid`,
accepted in every environment and the local default. Production market routes now serve
Hyperliquid instead of answering 503. `MARKET_DATA=mock` remains local only and backs the
Rust and browser tests.

## Amendment (2026-11-28): real prices in the simulations

The chat simulation and the portfolio demo keep simulated people and positions but quote the
configured `MarketData` through `mock::prices::DemoPrices` ([ADR 0011](0011-hyperliquid-market-data.md)).
They are no longer pure functions of a seed and a time: a chat line's price is the live price when it is said, and the portfolio is replayed from an account opened at 00:00 UTC 62 days back,
priced at hourly candle opens. With `MARKET_DATA=mock` (Rust and browser tests) they remain
deterministic. Without real prices the portfolio uses `mock::market` and says so. The chat
leaves out lines that quote a price when none was read within the last minute.

## Amendment (2026-10-10): the chat simulation

The owner asked for a busy chat to develop against: people chatting around the clock in
different rooms, with ordinary usernames and varied pictures. `mock::chat` (`CHAT_SIMULATION=mock`,
local only like the others) keeps this ADR's determinism, every line, reply, reaction and time
being a function of the room, a two-minute scene and a seed, but unlike the other mocks it
writes what it plays into the real chat tables through a `SimulationStore` port. Real people
must be able to reply and react to simulated messages, and simulated people answer real ones,
which a computed overlay could not do without duplicating the chat store's semantics. A room
is played lazily when it is read, claimed in a `chat_simulation` row so concurrent requests
write each line once; the table exists in production but stays empty there. Its people's
pictures are fetched once from public avatar services into the local picture store, so the
simulation needs network access for pictures (it falls back to initials) but not to run.

## Amendment (2026-10-14): portfolio records and shared Era evidence

Superseded on 2026-12-01 by [ADR 0018](0018-read-only-wallets.md): the simulated portfolio and its
`PortfolioData` port are gone, and local development connects a demo wallet instead.

`PortfolioData` supplies bounded normalized records, not ready-made statistics. A separate
Rust calculation service derives all portfolio accounting and analytics, so a future real
adapter reuses the same service. `PORTFOLIO_DATA=mock` requires local mode and mock market
data; absent or failed providers return 503 without static data fallback.

`mock::portfolio` is a deterministic account/time simulation with six-hour entries, 6–48-hour
holdings and 60 days of returned history. Prices come from the same perpetual instrument and
tick function as the terminal, with fictitious USDC/USD parity of 1. Historic executions stay
immutable and rolled-out cash effects enter an opening checkpoint. There are no D1 writes or
background tasks. Cold reconstruction is bounded to 65,536 slots since 2024-01-01; an optional
32-account prefix cache only accelerates replay and may be lost without changing results.

The authenticated snapshot and ten-minute SSE routes send versioned, calculated snapshots
using decimal strings and UTC timestamps. Browser formatting and interaction remain local;
financial calculations run in checked Rust fixed-point arithmetic. Era reads the same service
for portfolio, open positions and latest trade and explicitly reports unavailable evidence.
Open orders retain the existing separate hourly mock. The historical public JSON is removed;
its archive only supports calculation and browser regression tests. No real-funds access or
production mock activation is introduced.
