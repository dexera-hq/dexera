# Development workflow

Owner: Dexera maintainers | Reviewed: 2026-10-01

## Fresh checkout

Use the pinned Node and pnpm versions from the [README](../../README.md), plus rustup.
Run `pnpm run setup`, then `pnpm run doctor`. These use the repository scripts; plain
`pnpm setup` and `pnpm doctor` are pnpm's own commands. Setup installs from both lockfiles and installs Chromium.
On Linux, Playwright may need system packages: `pnpm exec playwright install --with-deps chromium`.

`pnpm dev` starts Rust and Next on loopback. Ports are derived from the canonical checkout path.
The runner rejects occupied or invalid ports instead of reusing another process. Override with
`DEXERA_WEB_PORT` and `DEXERA_API_PORT`. Each worktree has its own dependencies, build output and
artifact directory. Hash collisions remain possible and require explicit alternate ports.

The runner exports `DEXERA_API_ORIGIN` to Next and writes API/web logs plus run metadata under
`.artifacts/`. `.env.example` documents variables; the runner reads exported environment and
does not automatically source a root `.env`. Stop with Ctrl-C. It terminates its own process groups.

## Work on a change

1. Define expected behavior and its failure state; read the relevant source and docs.
2. Keep a plan for substantial work using [the plan guide](../plans/README.md).
3. Implement the smallest coherent change. Extend contracts and fixtures with behavior.
4. Run focused checks while iterating, then `pnpm verify` before reporting completion.
5. Inspect diagnostics, review the diff, update docs/quality gaps and record the actual results.

`pnpm check` runs formatting, architecture/docs/contract checks, types, unit/integration tests
and Clippy. `pnpm build` builds the Rust workspace and Next production app. `pnpm smoke` then
starts its own production stack and runs Playwright. `pnpm verify` runs all three.

The smoke suite checks desktop/mobile, API success, unavailable transport and malformed success
responses. Browser faults, failed requests, console output, traces, screenshots and video help
diagnose failures. The runner logs remain in the same artifact tree. Health success only proves
the infrastructure path. Future features need real workflow and failure assertions.

## CI and review

The workflow uses locked installs and the same `pnpm verify` entrypoint. It uploads `.artifacts/`
on failure. There is no deployment job. The scheduled documentation job checks links, ownership,
review age and discoverability; it cannot validate the meaning of prose.

Use the PR template to identify behavior, checks and remaining risks. Configure the `verify`
status as a required check in GitHub when repository governance is agreed. Merely adding the
workflow does not change branch protection or demonstrate a remote passing run.
