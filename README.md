# Dexera

Dexera is a crypto analysis and trading workspace. It brings charts, real DEX trading, portfolio
statistics, backtests, a strategy marketplace and contextual AI into one place, on the web and
on phones. The repository holds the Next.js web application and the Rust API, both deployed as
Cloudflare Workers.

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

Open the URL printed by the runner; the dashboard is at `/dashboard`, opening on the trading terminal. Market data comes
from Hyperliquid's free public API (set `DEXERA_MARKET_DATA=mock` to work offline on the
simulated market), news from investingLive's feed (`DEXERA_NEWS=mock` for the simulated wire) futures positioning from the CFTC's reports (`DEXERA_POSITIONING=mock` for made-up ones) and the ECB's and BoJ's meeting dates from their sites (`DEXERA_MEETINGS=mock` for made-up ones). The assistant and Portfolio records come from the API's local-only mock providers.
Connect wallet lists a Demo wallet, whose accounts read a simulated Hyperliquid, beside your own. The API runs in `wrangler dev` with a local D1 database;
the first start compiles it to WebAssembly. `wrangler dev` runs no cron, so the runner triggers the
every-minute ones itself (the market ingester's and the alert job's); `DEXERA_SCHEDULE=0` leaves them
to `/cdn-cgi/handler/scheduled?cron=*+*+*+*+*` and `?cron=*/1+*+*+*+*` on the API's port, as the
browser tests do. Service logs stream to the terminal, and sign-in
codes appear there (and in the run's `api.log`) instead of being emailed. Ports derive from the checkout path, so each worktree can run
independently. Override both when needed:

```sh
DEXERA_WEB_PORT=3000 DEXERA_API_PORT=4000 pnpm dev
```

No Cloudflare account, Resend key or other secret is needed locally. The runner records logs
in `.artifacts/` and stops its child processes on Ctrl-C.

## Verify a change

| Command                   | Evidence                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| `pnpm check`              | Formatting, import boundaries, docs, generated contracts, types, harness/client/Rust tests, Clippy  |
| `pnpm build`              | Native Rust build, the API Worker (wasm) and the Next production build                              |
| `pnpm smoke`              | Desktop/mobile browser checks of landing, sign in, status and terminal on a local production stack  |
| `pnpm verify`             | All three commands in sequence                                                                      |
| `pnpm contracts:generate` | Regenerate OpenAPI, TypeScript types, constants and validators, and the settings manifest from Rust |

Run `pnpm format` to apply formatting. CI uses the same commands, checks both Cloudflare
bundles and uploads diagnostics when verification fails. Merges to `main` deploy to Cloudflare
after CI passes. See [the development workflow](docs/engineering/workflow.md) and
[deployment](docs/engineering/deployment.md).

## Repository map

```text
apps/web/             Next.js on Workers (OpenNext), Arc UI, Hugeicons, Motion
apps/api/             Rust/axum API Worker (wasm), D1 migrations, Resend email
packages/api-client/  Generated API types, validators and a transport-agnostic client
contracts/            Generated OpenAPI contract and API settings manifest
scripts/              Local runner, deploy script, architecture/docs/contract checks
tests/                Harness tests and Playwright browser smoke
docs/                 Product context, decisions, plans and quality evidence
.claude/skills/arc/   Arc agent skill for coding agents
```

Start with [AGENTS.md](AGENTS.md), [ARCHITECTURE.md](ARCHITECTURE.md), or the
[documentation index](docs/index.md).

## Credits

The interface builds on [Arc](https://uiarc.dev), [Rare UI](https://rareui.com),
[AI Elements](https://elements.ai-sdk.dev), [Hugeicons](https://hugeicons.com),
and [web3icons](https://github.com/0xa3k5/web3icons). The
assistant's avatar is a port of [bloub](https://github.com/jeremy-prt/bloub) by Jérémy Perret,
an SVG recreation of the x.ai bot avatar; Dexera is not affiliated with x.ai, and bloub's MIT
licence covers its code, not the design it imitates. Licences and changes are listed in
[UI sources](apps/web/UI-SOURCES.md).
