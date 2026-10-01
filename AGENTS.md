# Working in Dexera

Owner: Dexera maintainers | Reviewed: 2026-10-01

Dexera is currently a repository foundation. Start with [README.md](README.md)
and the [architecture map](ARCHITECTURE.md). The product context is in
[docs/product/context.md](docs/product/context.md); all knowledge is indexed in
[docs/index.md](docs/index.md).

## Before editing

1. Read the relevant documentation and inspect the current checkout.
2. Define the requested outcome and the evidence that will demonstrate it.
3. For work spanning layers or carrying operational risk, create a plan using
   [the plan guide](docs/plans/README.md).
4. Keep work scoped. Add domains, dependencies and services when a real use case needs them.

## Development loop

- `pnpm run setup` installs locked dependencies and Chromium; `pnpm run doctor` diagnoses prerequisites.
- `pnpm dev` starts one isolated local stack and prints its URL and artifact directory.
- `pnpm check` runs static checks and tests; `pnpm build` builds both applications.
- `pnpm smoke` tests the built stack in a browser; `pnpm verify` runs the full sequence.
- After an API change, run `pnpm contracts:generate` and review the generated diff.
- Inspect logs and browser traces on failure. Fix the cause rather than weakening a gate.

## Boundaries

- Rust owns backend behavior. Next route handlers are thin transport/session boundaries.
- Follow the frontend import directions in [ARCHITECTURE.md](ARCHITECTURE.md).
- Runtime inputs are untrusted. Validate external data and keep vendor payloads behind adapters.
- Prefer beUI registry source for UI components. Read [the frontend guide](docs/engineering/frontend.md).
- Keep secrets, private data and signing material out of source, logs and fixtures.
- A model or strategy never grants itself execution authority. Future risk controls and signing
  must remain separate from untrusted strategies and generated text.

## Completion

Update affected docs, decisions and quality gaps in the same change. Record commands actually
run, failures and remaining limitations. A passing foundation smoke proves only the health path.
For behavior changes, verify the actual affected path, including its failure state.

Use English code, docs and Conventional Commits with a scope, such as
`chore(harness): add contract verification`. Use short-lived `gregorsternat/` branches.
Do not introduce deployment, real-funds access, product workers or paid agent automations while implementing
this foundation. Later releases follow [the security and release boundary](docs/engineering/security.md).
