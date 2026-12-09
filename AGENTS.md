# Working in Dexera

Dexera is a crypto analysis and trading workspace. People chart markets, trade spot and
perpetual markets on DEXs, track portfolio statistics, backtest manual and coded strategies,
publish and use strategies from a marketplace, and ask a contextual AI that cites its evidence.
Automated strategies keep running with the app closed. It targets responsive web, including
phones; native mobile comes later.

Real funds are at stake. Correctness, owner isolation and bounded execution authority come
before features. The [product context](docs/product/context.md) holds the requirements, the
[architecture map](ARCHITECTURE.md) the system shape, and [docs/index.md](docs/index.md) indexes
everything else. Setup and commands are in [README.md](README.md).

## Before editing

1. Read the relevant documentation and inspect the current checkout.
2. Define the requested outcome and the evidence that will demonstrate it.
3. For work spanning layers or carrying operational risk, create a plan using
   [the plan guide](docs/plans/README.md).
4. Keep work scoped. Add domains, dependencies and services when a real use case needs them.

## Development loop

- `pnpm run setup` installs locked dependencies, `worker-build` and Chromium; `pnpm run doctor` diagnoses prerequisites.
- `pnpm dev` starts the API Worker (local D1) and Next, and prints the URL and artifact directory.
- `pnpm check` runs static checks and tests; `pnpm build` builds the Workers and the web app.
- `pnpm smoke` tests the built stack in a browser; `pnpm verify` runs the full sequence.
- After an API change, run `pnpm contracts:generate` and review the generated diff.
- Schema changes are new files in `apps/api/migrations` (`apps/api/market-migrations` for stored
  market data); never edit an applied migration.
- Inspect logs and browser traces on failure. Fix the cause rather than weakening a gate.

## No production users yet

Dexera is deployed but nobody depends on it. Make breaking changes in place: replace an API route,
contract, screen or stored format and delete the old one in the same change, with no deprecated
copy, compatibility shim or staged rollout for pages or clients already open. This relaxes
compatibility only: applied migrations stay as they are, and security, owner isolation and
correctness are unchanged. Ask before deleting production data. Remove this section when the owner
says there are users.

## UI

- Use Arc first: follow the skill in [.claude/skills/arc/SKILL.md](.claude/skills/arc/SKILL.md)
  and install with `pnpm exec shadcn add @uiarc/<id>` from `apps/web`. Rare UI wins for toasts,
  the dashboard sidebar, the assistant's working states and any Rare UI component that clearly
  improves a place ([ADR 0021](docs/decisions/0021-rare-ui.md)). Use another registry only for a
  pre-made component neither has.
- Icons come only from free Hugeicons (`@hugeicons/react`, `@hugeicons/core-free-icons`).
- Keep surfaces and controls neutral on Arc's semantic tokens; use meaningful portfolio colors
  for gains, losses, fees and series (ADR 0004). Style with CSS modules; never hard-code colors.
- No meta subtitles: never narrate update cadence, as-of dates, method, samples or freshness in
  headings, ledes or notes. Default to none and mark late data with a badge (frontend guide, Copy).
- Record registry source and deliberate changes in [UI sources](apps/web/UI-SOURCES.md).
  Read [the frontend guide](docs/engineering/frontend.md).

## Boundaries

- Rust owns backend behavior. Next route handlers are thin transport/session boundaries.
- Follow the frontend import directions in [ARCHITECTURE.md](ARCHITECTURE.md).
- Runtime inputs are untrusted. Validate external data and keep vendor payloads behind adapters.
- Code must run on Cloudflare Workers: no threads or `std::time` in the API, no runtime code
  generation (`eval`, `new Function`) in either Worker.
- Every API route names a rate limit class in `lib.rs`; an action that can be spammed adds its own
  row to `limits/table.rs` ([ADR 0016](docs/decisions/0016-rate-limits.md)). Its screen keeps what the
  person typed and says when it works again. Prefer coalescing to refusing.
- Keep designs cheap and bounded: Dexera stays inside what Workers Paid includes, with no overage
  ([ADR 0022](docs/decisions/0022-workers-paid.md)). A new writer, job or stream states its cost
  against [the budgets](docs/engineering/deployment.md#plan-and-budgets), and a background writer
  counts against a ledger in `budget.rs`.
- Keep secrets, private data and signing material out of source, logs and fixtures.
- A model or strategy never grants itself execution authority. Risk controls and signing stay
  separate from untrusted strategies and generated text.

## Completion

Update affected docs, decisions and quality gaps in the same change. Record commands actually
run, failures and remaining limitations. For behavior changes, verify the actual affected path,
including its failure state.

Use English code, docs and Conventional Commits with a scope, such as
`feat(auth): add email code sign in`. Use short-lived branches named after the commit type,
such as `feat/waitlist-storage`, `fix/session-expiry` or `chore/update-deps`.
Merges to `main` deploy to Cloudflare after CI passes ([deployment](docs/engineering/deployment.md)).
Do not introduce real-funds access, product workers or paid agent automations without an
explicit decision. Releases follow [the security and release boundary](docs/engineering/security.md).
