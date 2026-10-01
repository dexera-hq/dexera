# Architecture

Owner: Dexera maintainers | Reviewed: 2026-10-01

## Current runtime

```mermaid
flowchart LR
  Browser --> Web[Next.js app]
  Web --> Proxy[Thin health route]
  Proxy --> Client[Validated API client]
  Client --> API[Rust Axum API]
  Rust[Rust response models] --> OpenAPI[Generated OpenAPI]
  OpenAPI --> Types[TypeScript and JSON Schema]
  Types --> Client
```

One pnpm workspace and one Cargo workspace share a repository and CI. Next owns routing,
rendering and browser interaction. Rust owns backend behavior. The health proxy preserves
a same-origin browser boundary; it adds no business logic. The API currently has no persistence
or provider dependencies. `/readyz` means this process can serve its current routes.

## Code boundaries

Frontend imports move from `app` to `features` to `components` to `lib`. A layer may skip
intermediate layers. Imports within one layer are allowed, except between feature siblings.
Shared packages cannot import applications. TypeScript AST inspection resolves aliases,
relative imports, re-exports, literal dynamic imports and `require` calls. Nonliteral module
loads are rejected. Compiler checks handle unresolved imports; Next checks server/client use.

`features/` is a reserved convention and will be created with the first real feature.
Composition across features belongs in `app/`. Reusable UI belongs in `components/`,
framework-independent helpers in `lib/`, and wire contracts in `packages/api-client/`.

The Rust service starts as one crate with explicit modules for configuration, HTTP, health,
contract export and telemetry. Rust module visibility, strict Clippy and tests enforce its
current boundaries. Add domain modules with their first behavior; split crates only when a
dependency or isolation requirement benefits. There is no claim that future domain isolation
is enforced by the present import checker.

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
| Identity     | Accounts, resource ownership, entitlements              | Subscription access grants no signing authority |

This map guides later implementation; it does not create empty services or frozen domain APIs.
Untrusted strategy execution will require a separately reviewed isolation boundary.

## Decisions and constraints

- [ADR 0001](docs/decisions/0001-foundation.md): Rust, Next.js, Motion, beUI and monorepo tooling.
- [ADR 0002](docs/decisions/0002-api-contracts.md): Rust-owned OpenAPI and generated clients.
- [Open decisions](docs/decisions/open.md): storage, hosting, providers and execution design.
- [Security](docs/engineering/security.md): product constraints from Notion.

Cloudflare remains an option to evaluate. A native Tokio/Axum process is not a Cloudflare Worker
deployment artifact. Choosing a hosting adapter or service needs a separate measured decision.
