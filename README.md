# Dexera

Dexera is a Cloudflare-first market-intelligence application. This repository contains the
buildable application foundation only: a static Next.js shell, a same-origin TypeScript Worker,
a portable Rust/WASM deterministic core, versioned contracts, D1 migrations, and licensed-safe
fixtures. It intentionally contains no live vendor connection, broker integration, or product
feature implementation.

## Prerequisites

- Node.js 24.18.0 (LTS) and pnpm 11.15.1 via Corepack
- Rust 1.97.1 stable with `clippy`, `rustfmt`, and `wasm32-unknown-unknown`
- `wasm-pack` 0.15.0 for executable WASM parity tests

Repository-owned toolchain files pin these versions. Cargo remains independently usable; Rust is
not modeled as a Turborepo dependency.

## Frozen support baseline

The repository uses LTS releases wherever the upstream project offers an LTS channel: Node.js 24 is
LTS and Next.js 16 is Active LTS. Rust, ESLint, TypeScript, pnpm, and the other development tools do
not all provide LTS channels, so Dexera pins a reviewed stable or officially supported release for
those tools instead. The complete decision record is [toolchain-policy.json](./toolchain-policy.json).

This is a manually selected baseline, not an evergreen update policy. All JavaScript dependencies,
Rust and WASM tools, and GitHub Actions are exact or lockfile-pinned; scheduled dependency updates
are disabled. Future upgrades are deliberate compatibility projects rather than automatic churn.

## Setup and verification

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm --filter @dexera/web exec playwright install chromium
cargo install wasm-pack --version 0.15.0 --locked
pnpm db:migrate:local
pnpm run ci
```

Run `pnpm dev` to start the Next.js and Worker development processes. The web shell is served by
Next.js during UI work; the Worker exposes `GET /api/v1/health` and serves the static export through
Wrangler after `pnpm build`. Local Cloudflare state is disposable and stored under `.wrangler`.
See [apps/web/README.md](./apps/web/README.md) for UI ownership, tokens, accessibility, motion, and
selective shadcn update rules.

## Repository layout

```text
apps/web             Next.js App Router static application and Dexera UI system
workers/app           TypeScript Module Worker and Cloudflare adapters
crates/market-core    Portable deterministic Rust library and WASM exports
contracts             OpenAPI, JSON Schema, and committed generated artifacts
migrations/d1         Append-only D1 migrations
fixtures              Licensed-safe deterministic fixtures
wrangler              Environment configuration documentation
scripts               Contract, migration, and repository-boundary checks
```

## Common commands

| Command                | Purpose                                                           |
| ---------------------- | ----------------------------------------------------------------- |
| `pnpm dev`             | Run web and Worker development tasks                              |
| `pnpm build`           | Build the static web export and Worker bundle                     |
| `pnpm format`          | Format JavaScript/TypeScript, docs, and Rust                      |
| `pnpm lint`            | Run strict ESLint, Markdown, boundary, and Clippy checks          |
| `pnpm typecheck`       | Type-check workspace packages                                     |
| `pnpm test`            | Run TypeScript and native Rust tests                              |
| `pnpm toolchain:check` | Reject drift from the manually frozen support baseline            |
| `pnpm check`           | Run all fast formatting, lint, type, test, contract, and DB gates |
| `pnpm run ci`          | Run `check` plus production and WASM builds/tests                 |
| `pnpm contracts:check` | Reject committed generated-artifact drift                         |
| `pnpm db:validate`     | Validate clean, repeated, upgrade, and constrained D1 behavior    |
| `pnpm rust:wasm:test`  | Execute the deterministic fixture in Node-backed WASM tests       |

## Environments

Wrangler defines `local`, `preview`, `staging`, and `production` shapes without resource IDs or
secrets. Pull requests map to preview, `main` maps to staging, and release tags map to production
after explicit approval. Resource provisioning and deployments are outside this foundation change.

## Troubleshooting

- If pnpm reports an engine mismatch, activate Node 24.18.0 and run `corepack enable`.
- If Cargo cannot build WASM, run `rustup target add wasm32-unknown-unknown --toolchain 1.97.1`.
- Delete `.wrangler/state` to reset disposable local Cloudflare state.
- Run `pnpm contracts:generate` only after editing source schemas, then review generated diffs.

See [AGENTS.md](./AGENTS.md) for repository-wide engineering rules and
[CONTRIBUTING.md](./CONTRIBUTING.md) for delivery and generated-file rules.
