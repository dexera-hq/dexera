# Refactor iterations

Use a refactor iteration to resolve evidenced structural friction without inventing cleanup or
changing product behavior.

Use the repository `AGENTS.md` for mandatory engineering rules and
[Architecture & Stack](https://app.notion.com/p/3ab4f197ad5d81e988a0e471ed874207) for accepted technical intent.

## Selection and scope

A refactor is an issue-backed iteration delivered through the normal branch and pull-request
workflow. Select one when recent work reveals duplicated validation, unclear ownership, brittle tests,
an eroding boundary, or a recurring workaround. A cadence may prompt review but is not a quota; if no
evidence-backed problem exists, make no change or placeholder entry.

Review from the latest refactor commit in `iterations.md` through the current implementation. If none
exists, name a bounded set of recent iterations, commits, directories, or workflows. Treat older code
as context and touch it only for a concrete problem exposed by that window or a small change required
to complete the refactor safely.

Look for:

- mixed responsibilities or code that cannot be tested independently
- duplicated validation or canonicalization that can drift
- bypassed Dexera UI, provider, storage, or contract interfaces
- coupled orchestration, deterministic computation, and platform adapters
- tests tied to incidental implementation details or missing stale and failure states
- unclear ownership in naming, dependencies, errors, data flow, generated sources, migrations,
  fixtures, or runtime configuration

Directory size alone is not evidence. Add a module, package, or crate boundary only when it creates
cohesive ownership, clear dependency direction, and a smaller interface.

## Invariants

- `apps/web` stays static; feature code imports through `components/ui` or `components/patterns`.
- `workers/app` owns networking, untrusted-input validation, Cloudflare bindings, orchestration, and
  platform adapters.
- `crates/market-core` stays portable, synchronous, deterministic, and free of I/O and platform
  types.
- `contracts` remains authoritative; never edit `contracts/generated` directly.
- `migrations/d1` stays append-only after production use.
- fixtures remain deterministic, licensed-safe, and free of credentials, user data, vendor payloads,
  and production identifiers.
- Preserve stable IDs, `schema_version`, `BASE/QUOTE`, decimal-string API values, scaled-integer core
  values, UTC RFC3339 timestamps, provenance, freshness, and uncertainty.

## Iteration definition

The issue and **Next iteration** entry must state:

- the review window and every evidence-backed problem
- affected modules, intended ownership, and any new dependency direction
- observable behavior and contracts that remain unchanged
- focused evidence proving behavior preservation
- exclusions and the expected `refactor(<scope>): <description>` title

Keep separable correctness, schema, API, configuration, migration, and product behavior changes out of
the refactor.

## Execution and completion

- Establish a passing focused baseline before restructuring covered behavior.
- Address the stated findings without broad cleanup; move tests with owning code and keep composition
  focused on wiring.
- Prefer Dexera interfaces to direct vendor or Cloudflare dependencies.
- Remove superseded private code and tests; add compatibility only for a real upgrade path.
- Add the narrowest deterministic coverage for preserved success, failure, stale, and
  insufficient-evidence behavior.
- Regenerate and review contracts only after source changes; validate D1 after migration changes.
- Confirm improved responsibilities and dependency direction, preserved behavior and contracts, no
  unrelated work, and intact determinism, integrity, security, licensing, and accessibility.
- Run `pnpm format`, `pnpm check`, and `pnpm run ci`.

After merge, record the refactor commit and pull request in `iterations.md`. Select subsequent work
only from an executable GitHub issue and accepted Notion context.
