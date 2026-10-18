# Profile visibility

Owner: Dexera maintainers | Reviewed: 2026-10-18

## Objective and scope

Add an Arc privacy card beside the Profile form. Persist public/private visibility on the
session owner's account, default private for every existing and new account. A public page
shows only username and avatar while public, and returns the same 404 as an unknown username
when private. No email, funds, portfolio or chat content is published.

Sources: [architecture](../../../ARCHITECTURE.md), [security](../../engineering/security.md),
[frontend](../../engineering/frontend.md), [backend](../../engineering/backend.md).

## Acceptance and steps

- [x] Add a new D1 migration and Rust visibility read/write/public lookup, with atomic owner/session checks.
- [x] Generate and review contracts; add thin web transport and a noncached public page.
- [x] Compose Arc Switch, inline status/error/retry and responsive side card.
- [x] Verify private defaults, owner isolation, strict payloads, publish/unpublish, public redaction and errors.
- [x] Verify browser save/reload/failure states, both themes and mobile widths; update docs.

## Decisions

Public access is opt-in and exposes a minimal separate DTO. Public responses and pages must
not be cached, so making a profile private takes effect for subsequent requests. Existing
avatar URLs and chat identities remain visible as before; this setting governs the public
profile page, not copies or already shared images. No wallet or real-funds access is added.

## Validation and remaining limitations

Implemented with `0005_profile_visibility.sql`, a Rust module and two store adapters,
generated contracts, a thin Next proxy, a dynamic anonymous page and the Arc side card.
Previous settings work remains intact. No dependency or registry code changes.

Passed checks:

- `cargo test -p dexera-api --test account --locked`.
- `cargo test -p dexera-api --test profile --locked`.
- `cargo test -p dexera-api --test http --test profile --locked`.
- `cargo test -p dexera-api --locked` after corrections.
- `cargo clippy -p dexera-api --all-targets --locked -- -D warnings`.
- `cargo clippy -p dexera-api --lib --target wasm32-unknown-unknown --locked -- -D warnings`.
- `pnpm contracts:generate`, `pnpm contracts:check`, `pnpm test:client`, `pnpm test:web`.
- TypeScript for `packages/api-client` and `apps/web`, scoped Biome, architecture/docs checks.
- `node .artifacts/profile-privacy-review.mjs` on the running local stack: initial read
  failure/retry; save failure without changing confirmed state; private default; publish,
  reload, signed-out public page; no email in its HTML; cache revalidation; unpublish and
  fresh 404; reload persistence; anonymous write rejection; both themes at
  390/768/1024/1440px without overflow. This exercises the migrated D1, not a fake browser flag.

Artifacts: `.artifacts/profile-privacy-{dark,light}-{width}.png`,
`.artifacts/public-profile-review.png`, and `/tmp/dexera-profile-review` traces. Desktop dark
and mobile light screenshots were visually inspected. The development site remains running
at `http://127.0.0.1:49157`; logs are
`.artifacts/dev-2026-10-18T18-11-05.055Z-56930`.

Failures resolved during implementation: a duplicated Rust visibility modifier and an
incorrect expanded-path client call were corrected; the generic HTTP route audit needed
an unconfigured service to be detected before validating its literal path placeholder;
an unused service binding was removed. Contract generation initially failed with sandbox
`spawnSync cargo EPERM`, then passed outside the sandbox. The first browser run incorrectly
expected a literal no-store HTML header in development; it now checks revalidation semantics
and verifies a fresh 404 after withdrawal. Next development sends no-cache/must-revalidate,
while the Rust endpoint always sends no-store. A Rust hot reload briefly left the local
Worker returning 503/broken-pipe errors; a clean restart restored the stack before the passing
browser run.

Added `tests/e2e/profile-privacy.spec.ts`. Command:
`DEXERA_ARTIFACT_DIR=<absolute current dev artifact directory> node_modules/.bin/playwright test --config .artifacts/profile-review.config.ts profile-privacy.spec.ts --workers=2`.
All four desktop/mobile scenarios reach their assertions but fail the unchanged shared
network diagnostics on aborted alerts, notifications and privacy-load GETs during React
strict-mode effects/navigation. This is not a clean browser-suite pass. The focused script
proves the affected path independently without claiming the fixture gate passed.

Remaining limits: the environment has Node 22 instead of the supported Node 24 to 26;
production build/browser validation and a separate accent audit were not performed. Existing
avatar URLs and already viewed copies remain outside the public-page visibility boundary.
No production migration, deployment, real-funds access or financial publication is claimed.

Generated-diff review confirms only two new route paths, the ProfileVisibility/PublicProfile
schemas and the unknown_profile error code were added; no existing operation changed.
Scoped Arc automated sweeps found no prohibited typography, colors, focus rings or decoration.
