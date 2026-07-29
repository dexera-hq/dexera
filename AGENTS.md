# Dexera agent guide

## Project

Dexera is a Cloudflare-first market-intelligence application. The repository combines a statically
exported Next.js application, one same-origin TypeScript Worker, a portable Rust/WASM deterministic
core, versioned contracts, D1 migrations, and licensed-safe fixtures.

Dexera provides research and explainable market context. It does not provide personalized advice,
broker connectivity, trade execution, or a public market-data API. Preserve determinism,
provenance, visible freshness and uncertainty, and explicit domain boundaries as the system grows.

## Architecture boundaries

- `apps/web` is a static App Router client. It must not add a Node server or server-only secrets.
- `workers/app` owns `/api/*`, Cloudflare bindings, scheduled work, and platform adapters. Static
  assets and APIs remain on one origin.
- `crates/market-core` is pure portable computation. Keep networking, filesystems, async runtimes,
  databases, and Cloudflare types out of the crate.
- `contracts` is the source of truth for external and persisted boundaries. Generated files under
  `contracts/generated` are committed outputs and must never be edited directly.
- `migrations/d1` is append-only after production use. Local and pre-production state is disposable;
  do not add legacy compatibility machinery unless a real upgrade path requires it.
- `fixtures` must be deterministic and licensed-safe. Never commit vendor payloads, user data,
  credentials, realistic secrets, or production resource identifiers.

## Required workflow

`toolchain-policy.json` is the source of truth for the manually selected support baseline. Use the
exact Node.js and pnpm versions pinned by `.node-version`, `.nvmrc`, and `packageManager`, the Rust
toolchain pinned by `rust-toolchain.toml`, and the locked local JavaScript tools. Do not rely on
ambient formatter, linter, compiler, or `wasm-pack` versions.

LTS is required where upstream offers it: Node.js uses an LTS release and Next.js uses Active LTS.
Rust, ESLint, TypeScript, pnpm, and the remaining tools do not publish community LTS channels, so the
policy records a reviewed stable or officially supported line instead. This baseline is intentionally
frozen: there is no scheduled dependency-update bot. Do not change tool or dependency versions as
drive-by maintenance; upgrades require an explicit decision and a complete compatibility review.

After every change, including documentation and configuration changes, run:

```sh
pnpm format
pnpm check
```

Before handing work off, run the complete CI-equivalent suite:

```sh
pnpm run ci
```

`pnpm check` verifies the frozen toolchain policy, formatting, repository-wide ESLint rules, the Base
UI import boundary, Clippy, TypeScript, unit and workerd integration tests, native Rust tests,
versioned contracts, generated artifact drift, and repeatable local D1 migrations. `pnpm run ci`
also verifies the installed `wasm-pack`, builds the static web and Worker bundles, and executes the
WASM build and native/WASM parity fixture. Do not claim a check passed unless it ran successfully. If
a required tool or local runtime cannot run, report the exact blocker.

Wrangler and Miniflare checks use disposable local state and may need permission to open a loopback
port. A skipped or sandbox-blocked integration test is not a pass. Delete `.wrangler/state` only when
resetting disposable local state is intentional.

When changing OpenAPI, JSON Schema, queue, or storage sources, run `pnpm contracts:generate`, review
the generated diff, and commit source and output together. `pnpm contracts:check` must remain clean.
When changing D1 migrations, verify both a clean application and repeat application with
`pnpm db:validate`.

When adding another language, generated artifact, or toolchain, update `toolchain-policy.json` and
extend `pnpm format`, `pnpm check`, and `pnpm run ci` so formatting, static analysis, dependency
validation, tests, and builds remain enforced locally and in GitHub Actions. Pin the tool and GitHub
Action versions immutably and commit every lockfile change.

## Engineering expectations

- Prefer focused modules and explicit composition over large files with mixed responsibilities.
- Validate untrusted input at API, queue, storage, and provider boundaries; return versioned errors
  without secrets, provider payloads, or platform identifiers.
- Keep prices and thresholds as decimal strings at API boundaries and scaled integers in Rust/WASM.
- Preserve stable IDs, `schema_version`, canonical `BASE/QUOTE` symbols, and UTC RFC3339 timestamps.
- Feature code imports Dexera components from `components/ui` or `components/patterns`; only the local
  UI layer may import `@base-ui/react` directly.
- Use native HTML for simple controls and Base UI behavior for composites. Preserve accessible names,
  keyboard operation, focus restoration, visible focus, reduced motion, and non-color status cues.
- Keep Cloudflare, vendor, OpenAI, Resend, identity, queue, and object-store behavior behind
  Dexera-owned interfaces and versioned contracts.
- Add the narrowest effective deterministic test whenever behavior changes. Cover failure and stale
  states, not only successful paths.
- Avoid unrelated refactors, speculative abstractions, and comments that merely restate code.

Review every change for correctness, deterministic behavior, data integrity, security, accessibility,
contract and migration compatibility, licensed-data handling, maintainability, and adequate tests.
