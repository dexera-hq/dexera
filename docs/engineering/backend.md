# Backend and contracts

Owner: Dexera maintainers | Reviewed: 2026-10-09

`apps/api` is a Rust crate compiled to WebAssembly and deployed as the private `dexera-api`
Cloudflare Worker ([ADR 0003](../decisions/0003-cloudflare-hosting.md)). One axum router serves
both the Worker entry (`src/worker_entry.rs`, wasm only) and native tests. Storage
(`AuthStore`), email (`Mailer`), time (`Clock`, `Timer`) and providers (`MarketData`,
`Assistant`) are traits: D1, Resend, `Date.now()`, `setTimeout` and the configured providers in
the Worker; memory, a recording mailer, a fixed clock that sleeping advances and the mock
providers in tests.

Values are typed where they enter. `auth::credentials` holds `EmailAddress`, `EmailCode` and
`SessionToken` (parsed once; codes and tokens redact their `Debug` output) and the digests that
represent them at rest. `store` holds record ids (`CodeId`, `AccountId`) and records;
`clock::Timestamp` is Unix milliseconds with `Duration` arithmetic; auth limits are `Duration`
constants in `auth`. `config::Config` and `config::Providers` read every `Setting` through one
function, so the Worker entry only supplies the lookup and the parsing is tested natively.
Refusals are typed (`ConfigError`) and name the setting and what it accepts, never the value.

| Route                        | Meaning                                                              |
| ---------------------------- | -------------------------------------------------------------------- |
| `GET /healthz`               | Liveness only                                                        |
| `GET /readyz`                | Configuration is valid and D1 answers a query (503 if not)           |
| `POST /v1/auth/email-codes`  | Emails a six digit code (202), rate limited (429)                    |
| `POST /v1/auth/session`      | Verifies a code and returns a session token (201)                    |
| `GET /v1/auth/session`       | Returns the account for a bearer token                               |
| `DELETE /v1/auth/session`    | Revokes a session (204)                                              |
| `GET /v1/market/instruments` | The instrument catalog and its data source; requires a session       |
| `GET /v1/market/candles`     | Candle history, oldest first; `before_ms` pages back; session        |
| `GET /v1/market/stream`      | SSE: forming candle, closed candle and ticker each second; session   |
| `POST /v1/assistant/replies` | SSE: reasoning and tool calls, citations, text deltas, done; session |

Errors share one shape: `{ "error": { "code", "message", "retry_after_seconds"? } }`; messages
are safe to show to people. The responses the web application answers with itself (invalid
request, signed out, each domain's outage) are exported with the contract
(`ApiError::shared`), so both use the same status and wording. Auth rules are in [ADR 0005](../decisions/0005-email-code-auth.md).
The API trusts `x-dexera-client` (the visitor IP) because only the web Worker can reach it.

## Configuration

| Name                 | Kind   | Notes                                                              |
| -------------------- | ------ | ------------------------------------------------------------------ |
| `DB`                 | D1     | Database `dexera`; migrations in `apps/api/migrations`             |
| `AUTH_SECRET`        | Secret | At least 32 bytes; keys code and client digests                    |
| `EMAIL_DELIVERY`     | Var    | `resend` in production; `log` only with `DEXERA_ENVIRONMENT=local` |
| `RESEND_API_KEY`     | Secret | Required for `resend`                                              |
| `EMAIL_FROM`         | Var    | `Dexera <auth@send.usedexera.com>`                                 |
| `DEXERA_ENVIRONMENT` | Var    | `production` or `local`                                            |
| `MARKET_DATA`        | Var    | `mock` (local only) or unset; unset makes market routes answer 503 |
| `ASSISTANT`          | Var    | `mock` (local only, needs `MARKET_DATA`) or unset                  |

Missing or invalid configuration does not crash the Worker: liveness still answers, while auth
routes and readiness return 503 and the log names the missing setting, never its value.

`config::manifest` exports the setting names (variables and secrets), the D1 binding, the local
development settings (`LOCAL_SETTINGS`) and the secrets' rules as `contracts/settings.json`.
The dev runner writes the local settings from it, the deploy script syncs and pre-checks the
secrets it lists, and a harness test holds `wrangler.jsonc` to its variables.

Requests receive a UUID request ID; valid canonical incoming UUIDs are propagated. JSON logs
contain matched route patterns and event names, not raw paths, queries, headers, bodies,
addresses, codes or tokens. The local `log` mailer is the exception by design: it prints codes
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

To add a provider: implement the trait in a new adapter module, accept a new value for its
setting in `config::Provider`, select it in `worker_entry::state_from`, and add contract tests.
`config::Providers` configures each domain on its own and refuses an assistant without market
data.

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
