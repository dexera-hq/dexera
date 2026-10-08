# Dexera

Owner: Dexera maintainers | Reviewed: 2026-10-08

Crypto analysis and trading workspace, in early development. The repository contains a Next.js
web application and a Rust API, both deployed as Cloudflare Workers. Today it serves a waitlist
landing page, email code sign in and sign up, and an API status page. Product features are
described in the [project context](docs/product/context.md).

## Start locally

Install Node.js **24.21.0** (see `.node-version`), pnpm **11.21.0**, and
[rustup](https://rustup.rs/). Rust **1.98.1** and its wasm32 target are selected by
`rust-toolchain.toml`. Node 26 is also supported locally; CI uses the pinned Node 24 version.
macOS and Linux are supported by the local process runner.

```sh
pnpm run setup
pnpm run doctor
pnpm dev
```

Open the URL printed by the runner. The API runs in `wrangler dev` with a local D1 database;
the first start compiles it to WebAssembly. Sign-in codes are written to the run's `api.log`
instead of being emailed. Ports derive from the checkout path, so each worktree can run
independently. Override both when needed:

```sh
DEXERA_WEB_PORT=3000 DEXERA_API_PORT=4000 pnpm dev
```

No Cloudflare account, Resend key or other secret is needed locally. The runner records logs
in `.artifacts/` and stops its child processes on Ctrl-C.

## Verify a change

| Command                   | Evidence                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm check`              | Formatting, import boundaries, docs, generated contracts, types, harness/client/Rust tests, Clippy |
| `pnpm build`              | Native Rust build, the API Worker (wasm) and the Next production build                             |
| `pnpm smoke`              | Desktop/mobile browser checks of landing, sign in and status against a local production stack      |
| `pnpm verify`             | All three commands in sequence                                                                     |
| `pnpm contracts:generate` | Regenerate OpenAPI, TypeScript types and standalone validators from Rust                           |

Run `pnpm format` to apply formatting. CI uses the same commands, checks both Cloudflare
bundles and uploads diagnostics when verification fails. Merges to `main` deploy to Cloudflare
after CI passes. See [the development workflow](docs/engineering/workflow.md) and
[deployment](docs/engineering/deployment.md).

## Repository map

```text
apps/web/             Next.js on Workers (OpenNext), Arc UI, Hugeicons, Motion
apps/api/             Rust/axum API Worker (wasm), D1 migrations, Resend email
packages/api-client/  Generated API types, validators and a transport-agnostic client
contracts/            Generated OpenAPI contract
scripts/              Local runner, deploy script, architecture/docs/contract checks
tests/                Harness tests and Playwright browser smoke
docs/                 Product context, decisions, plans and quality evidence
.claude/skills/arc/   Arc agent skill for coding agents
```

Start with [AGENTS.md](AGENTS.md), [ARCHITECTURE.md](ARCHITECTURE.md), or the
[documentation index](docs/index.md).
