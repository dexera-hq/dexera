# Dexera agent guide

Dexera provides deterministic, provenance-aware market research and explainable context.

## Scope and boundaries

- Build research and explainable market context only. Do not add personalized advice, broker
  connectivity, trade execution, or a public market-data API.
- `apps/web` is a static App Router client. Do not add a Node server or server-only secrets.
- `workers/app` owns `/api/*`, Cloudflare bindings, scheduled work, and platform adapters. Keep
  static assets and APIs on one origin.
- `crates/market-core` is portable deterministic computation. Keep networking, filesystems, async
  runtimes, databases, and Cloudflare types out of it.
- `contracts` is the source of truth for external and persisted boundaries. Never edit
  `contracts/generated` directly.
- `migrations/d1` is append-only after production use. Do not add compatibility machinery without a
  real upgrade path.
- `fixtures` must be deterministic and licensed-safe. Never commit vendor payloads, user data,
  credentials, realistic secrets, or production resource identifiers.

## Workflow

- Use the exact tools and dependencies pinned by `toolchain-policy.json`, repository configuration,
  and lockfiles. Do not use ambient tool versions. Treat upgrades as explicit, scoped changes.
- After every change, including documentation and configuration changes, run:

  ```sh
  pnpm format
  pnpm check
  ```

- Before handoff, run:

  ```sh
  pnpm run ci
  ```

- A skipped or sandbox-blocked gate is not a pass; report the blocker. Wrangler and Miniflare may
  require loopback access. Delete `.wrangler/state` only for an intentional disposable-state reset.
- After changing OpenAPI, JSON Schema, queue, or storage sources, run
  `pnpm contracts:generate`, review the generated diff, and keep source and generated output
  together.
- After changing D1 migrations, run `pnpm db:validate` to verify clean and repeated application.
- When adding a language, generated artifact, or toolchain, update `toolchain-policy.json` and the
  `format`, `check`, and `ci` gates. Pin tools and GitHub Actions immutably.

## Engineering rules

- Preserve determinism, provenance, visible freshness and uncertainty, explicit domain boundaries,
  stable IDs, `schema_version`, canonical `BASE/QUOTE` symbols, and UTC RFC3339 timestamps.
- Validate untrusted API, queue, storage, and provider input. Return versioned errors without
  secrets, provider payloads, or platform identifiers.
- Keep prices and thresholds as decimal strings at API boundaries and scaled integers in Rust/WASM.
- Keep Cloudflare, vendor, OpenAI, Resend, identity, queue, and object-store behavior behind
  Dexera-owned interfaces and versioned contracts.
- Feature code imports Dexera components from `components/ui` or `components/patterns`; only the
  local UI layer may import `@base-ui/react` directly.
- Use native HTML for simple controls and Base UI for composites. Preserve accessible names,
  keyboard operation, focus restoration, visible focus, reduced motion, and non-color status cues.
- Add the narrowest deterministic test for behavior changes, including relevant failure and stale
  states.
- Avoid unrelated refactors and speculative abstractions.
- Review changes for correctness, determinism, data integrity, security, accessibility, contract and
  migration compatibility, licensed-data handling, maintainability, and adequate tests.
