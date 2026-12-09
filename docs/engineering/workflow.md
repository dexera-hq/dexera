# Development workflow

Owner: Dexera maintainers | Reviewed: 2026-11-30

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
console output, traces and screenshots help diagnose failures; runner logs stay in the same
artifact tree. It is offline: market data is simulated and simulated people have no pictures,
which would come from the internet. `tests/e2e/global-setup.ts` builds the portfolio calculator
once, so that no test waits on Cargo's locks.

The suite runs three workers everywhere. Locally, suites of several worktrees take turns (one
waits, and says so), and one whose shell is killed stops its browsers and servers. Besides ports,
each worktree has its own Wrangler inspector port and registry of running Workers. Cargo's
registry and Wrangler's and Playwright's downloads in the home directory stay shared.

`machine.jsonl` (`scripts/monitor.mjs`) samples every second: load, Linux pressure, each service
process's state, and how long the API, the API with D1, the web server and a disk flush took. One
slower than two seconds prints `[WebServer] stall: …` among the test results. When a run stalls:

- `disk` slow, or a process in state `D` with pressure in `io`: the machine's disk;
- every probe slow, or a high `lateMs` or `cpu` pressure: the machine is overloaded;
- `d1` slow and `api` fast: D1 or a statement;
- `api` slow with a quiet disk and machine: workerd, Wrangler or the Worker's own code.

## CI, review and deployment

CI and Deploy share one setup action (`.github/actions/setup`). The repository is public, so
standard runners cost nothing and CI is arranged for speed. A `scope` job
(`scripts/ci-scope.mjs`) first decides how much a run needs:

- **full:** in parallel, `check` runs `pnpm check:web` (no Rust), `rust` runs `pnpm check:rust`
  (with the web unit tests, which run the Rust fixture program),
  `bundles` builds both Cloudflare bundles with `pnpm check:bundles`, and six `smoke` shards each
  build what they serve (`pnpm build:smoke`: the API Worker, the Next app and the native portfolio
  fixture program, at once) and run a sixth of the browser suite. Shards set
  `DEXERA_API_PREBUILT=1`, so `wrangler dev` serves that Worker instead of building it again.
- **docs:** every changed file is Markdown or under `docs/`, so only Prettier, `pnpm check:docs`
  and the documentation harness test run.
- **reused:** a push to `main` whose exact tree a pull request or the merge queue already verified
  reuses that result. Each verifying job uploads a `verified-<tree>-<job>` marker kept for seven
  days, and only markers from this repository's own branches count. A squash merge of an
  up-to-date pull request has the same tree; any other merge runs again. A push that changes
  `.github/`, a lockfile or a toolchain pin always runs on `main` itself, which also refreshes
  the caches.

A push whose predecessor has no successful CI run on `main` (failed, cancelled, still running or
never started) takes the full scope, as does one whose diff or lookups cannot be read: a diff
vouches for nothing before it, and Deploy ships the whole tree. GitHub counts a skipped job as a
pass, so `verify` fails unless every job the scope calls for succeeded. Drafts run the same checks.

Pull requests run strangers' code: the workflow uses `pull_request` (never `pull_request_target`),
read-only tokens that checkout does not keep, no secrets and no self-hosted runner. Logs and
failure artifacts are public, so neither may hold a real secret.

Only `main` saves caches (Cargo state through `Swatinem/rust-cache`, the pnpm store and
Chromium), except `worker-build`: it publishes no binaries and takes almost four minutes to
compile, so its small cache is keyed on its version alone and saved from any branch, which only
that branch can read. Pull requests restore `main`'s entries, falling back to the newest older
entry after a lockfile change, which keeps the repository inside GitHub's 10 GB cache quota.
Smoke shard 1 saves the `wasm` Cargo cache that the other shards, `bundles` and Deploy restore.
Dependabot groups updates into one pull request per ecosystem, and npm security fixes into one
more. When a parent pins a vulnerable transitive version, an `overrides` entry in
`pnpm-workspace.yaml` lifts it, with the advisory and the condition for removing it beside it.

Each job uploads `.artifacts/` on failure. CI records no video,
which costs the runners the most; traces and screenshots remain. When CI passes for a push to
`main`, the Deploy workflow releases to Cloudflare; see [deployment](deployment.md). The
scheduled documentation job checks links, ownership, review age and discoverability; it cannot
validate the meaning of prose.

Use the PR template to identify behavior, checks and remaining risks. The `main` ruleset requires
the `verify` status, which stands for every other job. How many approvals it requires is an
[open decision](../decisions/open.md).
