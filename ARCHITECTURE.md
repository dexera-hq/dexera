# Architecture

Owner: Dexera maintainers | Reviewed: 2026-10-09

## Current runtime

```mermaid
flowchart LR
  Browser --> Web["dexera-web Worker (Next.js via OpenNext)"]
  Web -->|"API service binding"| API["dexera-api Worker (Rust/axum, wasm)"]
  API --> D1[(D1: accounts, codes, sessions)]
  API -->|HTTPS| Resend[Resend email]
  Rust[Rust response models] --> OpenAPI[Generated OpenAPI]
  OpenAPI --> Client[TS types and standalone validators]
  Client --> Web
```

Both applications run on Cloudflare ([ADR 0003](docs/decisions/0003-cloudflare-hosting.md)).
Next owns routing, rendering, browser interaction and the session cookie. Rust owns backend
behavior: sign-in codes, accounts, sessions, rate limits and email. The API Worker has no public
route; Next route handlers are thin transport/session boundaries in front of it. Locally the
same Workers run in `wrangler dev` with a local D1, and Next reaches the API over loopback HTTP.

## Code boundaries

Frontend imports move from `app` to `features` to `components` to `lib`. A layer may skip
intermediate layers. Imports within one layer are allowed, except between feature siblings.
Shared packages cannot import applications. TypeScript AST inspection resolves aliases,
relative imports, re-exports, literal dynamic imports and `require` calls. Nonliteral module
loads are rejected. Compiler checks handle unresolved imports; Next checks server/client use.

`features/waitlist`, `features/auth` and `features/status` compose pages; `app/` mounts them.
Arc registry UI and shared pieces such as the wordmark live in `components/`. `lib/` holds
browser-safe contracts (`web-api.ts` for the app's own routes, `site.ts`) and `lib/server/` the
server-only helpers (API transport, session cookie, origin and body checks). Wire contracts
generated from Rust live in `packages/api-client/`.

The Rust service is one crate. Routes depend on the `AuthStore`, `Mailer` and `Clock` traits;
the wasm-only `worker_entry` module supplies D1, Resend and Worker time. Credentials, ids and
times are distinct types (`auth::credentials`, `store`, `clock::Timestamp`), parsed once at the
edge; their schemas in the contract come from the same constants that enforce them. Rust module visibility,
strict Clippy on both targets and tests enforce the current boundaries. Split crates only when
a dependency or isolation requirement benefits.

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

Identity has its first slice (email code accounts and sessions). The rest of the map guides
later implementation; it does not create empty services or frozen domain APIs. Untrusted
strategy execution will require a separately reviewed isolation boundary.

## Decisions and constraints

- [ADR 0001](docs/decisions/0001-foundation.md): Rust, Next.js, Motion and monorepo tooling.
- [ADR 0002](docs/decisions/0002-api-contracts.md): Rust-owned OpenAPI and generated clients.
- [ADR 0003](docs/decisions/0003-cloudflare-hosting.md): Cloudflare Workers, D1 and Resend.
- [ADR 0004](docs/decisions/0004-ui-library.md): Arc first, Hugeicons, black and white theme.
- [ADR 0005](docs/decisions/0005-email-code-auth.md): email code sign in and server sessions.
- [Open decisions](docs/decisions/open.md): automation runtime, providers and execution design.
- [Security](docs/engineering/security.md): implemented controls and product constraints.
