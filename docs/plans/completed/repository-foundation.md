# Repository foundation

Owner: Dexera maintainers | Reviewed: 2026-10-01

## Objective

Create a runnable Rust/Next foundation and harness from the empty repository. Carry the
Notion requirements into versioned context. Keep all business functionality for later work.

## Acceptance criteria

- A fresh checkout installs reproducibly using pinned tooling and lockfiles.
- Next and Rust start in a worktree without secrets, with isolated ports and useful logs.
- beUI and Motion are wired into a minimal accessible health demonstration.
- Rust contracts generate the frontend types and runtime validator, with CI drift detection.
- Import/docs checks reject actual violations; browser tests retain failure evidence.
- Architecture, sources, decisions and unresolved product choices are discoverable locally.

## Progress

- [x] Read project and engineering Notion sources and the harness article.
- [x] Select scaffold stack; document unresolved hosting/storage/providers.
- [x] Build Rust health service, Next shell and generated client boundary.
- [x] Add runner, diagnostics, quality checks, CI and maintenance guidance.
- [x] Complete integrated verification and independent review.

## Decisions

Use one Rust crate until real domains justify more structure. Keep native Axum portable without
claiming Cloudflare compatibility. Use a real health path for end-to-end infrastructure evidence.
The beUI CLI hit a public shadcn endpoint 403; exact official registry source was imported and
recorded in the beUI provenance file, now [UI sources](../../../apps/web/UI-SOURCES.md).

## Validation record

Validated locally on 2026-10-01:

- `pnpm install --frozen-lockfile`: passed.
- `pnpm run setup`: locked dependencies and Chromium installation passed.
- `pnpm run doctor`: prerequisites and Chromium launch passed.
- `npm exec --yes --package=node@24.21.0 -- pnpm verify`: passed the full sequence.
- 14 harness checks, 2 API client tests, 4 real proxy integration tests, 9 Rust tests and
  6 desktop/mobile browser tests passed. Formatting, types, contract drift, architecture,
  documentation, Clippy and both builds passed.
- Browser validation includes the real web-to-Rust health path, keyboard activation,
  mobile reduced motion, unavailable and malformed responses. Screenshots were inspected.
- The service runner stopped its children and released both ports after browser tests.

Independent review found and fixed two checker bypasses: source hidden in a directory called
`generated`, and a new shared package outside the original scan. Fixture tests now cover both.
Proxy integration tests complement browser interception by exercising actual upstream HTTP
failure and invalid JSON structure.

Runtime/browser logs, screenshots and reports are retained locally in `.artifacts/` (ignored by
Git); failing CI uploads that directory. GitHub workflows are authored but have not run remotely.
No deployment, branch-protection setting, database, external integration or product feature was created.
