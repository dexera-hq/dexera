# Dexera

Owner: Dexera maintainers | Reviewed: 2026-10-01

Repository foundation for a crypto analysis and trading workspace. The scaffold contains a
Next.js web application, a Rust HTTP service and an executable development harness.
The only runnable flow checks API health. Product features are described in the
[project context](docs/product/context.md).

## Start locally

Install Node.js **24.21.0** (see `.node-version`), pnpm **11.21.0**, and
[rustup](https://rustup.rs/). Rust **1.98.1** is selected by `rust-toolchain.toml`.
Node 26 is also supported locally; CI uses the pinned Node 24 version.
macOS and Linux are supported by the local process runner.

```sh
pnpm run setup
pnpm run doctor
pnpm dev
```

Open the URL printed by the runner and choose **Check API**. Ports derive from the checkout
path, so each worktree can run independently. Override both when needed:

```sh
DEXERA_WEB_PORT=3000 DEXERA_API_PORT=4000 pnpm dev
```

No external service, account or environment secret is needed. The runner sets the internal
API origin. It records logs in `.artifacts/` and stops its child processes on Ctrl-C.

## Verify a change

| Command                   | Evidence                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `pnpm check`              | Formatting, import boundaries, docs, generated contracts, types, harness/client/Rust tests, Clippy |
| `pnpm build`              | Rust binaries and Next production build                                                            |
| `pnpm smoke`              | Desktop/mobile browser checks against the built local stack                                        |
| `pnpm verify`             | All three commands in sequence                                                                     |
| `pnpm contracts:generate` | Regenerate OpenAPI, TypeScript and runtime JSON Schema from Rust                                   |

Run `pnpm format` to apply formatting. CI uses the same commands and uploads diagnostics
when verification fails. See [the development workflow](docs/engineering/workflow.md).

## Repository map

```text
apps/web/             Next.js, React, Tailwind, Motion and beUI source
apps/api/             Rust/Axum service, configuration, health and JSON tracing
packages/api-client/  Generated API types/schema and validated HTTP client
contracts/            Generated OpenAPI contract
scripts/              Local runner, architecture/docs/contract checks
tests/                Harness tests and Playwright browser smoke
docs/                 Product context, decisions, plans and quality evidence
```

Start with [AGENTS.md](AGENTS.md), [ARCHITECTURE.md](ARCHITECTURE.md), or the
[documentation index](docs/index.md).
