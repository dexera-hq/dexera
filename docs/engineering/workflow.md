# Development workflow

Owner: Dexera maintainers | Reviewed: 2026-10-09

## Fresh checkout

Use the pinned Node and pnpm versions from the [README](../../README.md), plus rustup.
Run `pnpm run setup`, then `pnpm run doctor`. These use the repository scripts; plain
`pnpm setup` and `pnpm doctor` are pnpm's own commands. Setup installs from both lockfiles,
installs the `worker-build` matching the locked `worker` crate, and Chromium. `rust-toolchain.toml` adds the wasm32 target.
On Linux, Playwright may need system packages: `pnpm exec playwright install --with-deps chromium`.

If a tool manager sets `RUSTUP_TOOLCHAIN` (mise does for `rust = "latest"`), it overrides
`rust-toolchain.toml`. `pnpm run doctor` reports this; with mise, set `MISE_RUST_VERSION` to the
pinned version or install it so the pin wins.

`pnpm dev` starts the API Worker in `wrangler dev` and Next on loopback. It applies D1
migrations to a local database in `apps/api/.wrangler/state`, writes a fresh random
`AUTH_SECRET` and the API's local settings from `contracts/settings.json` (`EMAIL_DELIVERY=log`
and the mock providers), so sign-in codes are logged instead of emailed. The
first start compiles the Rust Worker to wasm and can take a few minutes.

Ports are derived from the canonical checkout path. The runner rejects occupied or invalid ports
instead of reusing another process. Override with `DEXERA_WEB_PORT` and `DEXERA_API_PORT`. Each
worktree has its own dependencies, build output, local database and artifact directory.
Ctrl+C, SIGTERM or closing the terminal (SIGHUP, which is what reaches the runner when pnpm exits
on Ctrl+C first) stops both services' process groups, so no Worker or Next server outlives it.

The runner exports `DEXERA_API_ORIGIN` to Next and writes API, web and migration logs plus run
metadata under `.artifacts/`. It also streams API and web output to its terminal through
`scripts/log-format.mjs`: one line per request with status and duration, the API's JSON events
as `name key=value`, sign-in codes highlighted, warnings and errors colored, and startup chatter
hidden. The log files keep every raw line; colors follow the terminal and `NO_COLOR`. Values in the ignored `apps/api/.dev.vars` override the local API
variables. Stop with Ctrl-C. It terminates its own process groups.

## Work on a change

1. Define expected behavior and its failure state; read the relevant source and docs.
2. Keep a plan for substantial work using [the plan guide](../plans/README.md).
3. Implement the smallest coherent change. Extend contracts and fixtures with behavior.
4. Run focused checks while iterating, then `pnpm verify` before reporting completion.
5. Inspect diagnostics, review the diff, update docs/quality gaps and record the actual results.

`pnpm check` runs formatting, architecture/docs/contract checks, types, unit/integration tests
and Clippy for the native and wasm targets. `pnpm build` builds the Rust workspace, the API
Worker and the Next production app. `pnpm smoke` then starts its own production stack with an
empty D1 and runs Playwright. `pnpm verify` runs all three.

The smoke suite reads sign-in codes from the run's `api.log`. Browser faults, failed requests,
console output, traces, screenshots and (locally) video help diagnose failures; runner logs stay in the
same artifact tree.

## CI, review and deployment

CI and Deploy share one setup action (`.github/actions/setup`). CI runs the work of
`pnpm verify` in parallel jobs: `check` runs `pnpm check`, then `pnpm check:bundles`, which
builds both Cloudflare bundles with `wrangler deploy --dry-run`; four `smoke` shards each run
`pnpm build:smoke` (the API Worker, the Next app and the native portfolio fixture program the
browser tests compute reference snapshots with) and a quarter of the browser suite
(`pnpm smoke --shard=N/4`). Each job uploads `.artifacts/` on failure. CI records no video,
which costs the two-core runners the most; traces and screenshots remain. When CI passes for a push to
`main`, the Deploy workflow releases to Cloudflare; see [deployment](deployment.md). The
scheduled documentation job checks links, ownership, review age and discoverability; it cannot
validate the meaning of prose.

Use the PR template to identify behavior, checks and remaining risks. Configure the `check`
and `smoke` statuses as required checks in GitHub when repository governance is agreed. Merely adding the
workflows does not change branch protection or demonstrate a remote passing run.
