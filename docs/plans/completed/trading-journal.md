# Trading journal

Owner: Dexera maintainers | Reviewed: 2026-12-01

## Objective and scope

Add private notes and tags to closed portfolio trades, with a Journal view in Portfolio.
The owner selected this feature after reviewing the current main branch. Start from
`072336c` on `feat/trading-journal`. Financial results continue to come from Rust's
wallet ledger; journal text grants no execution authority and is never sent to Era.

## Acceptance criteria

- People open a closed trade, write notes and tags, save, edit and clear the entry.
- A Journal view finds saved entries by asset, note or tag and opens their trade details.
- Entries survive reload and are private to the signed-in account. A trade must belong to
  a currently linked wallet; disconnecting the wallet removes its journal entries.
- Full wallet ID and trade number identify entries. Display IDs are not authorization keys.
- Conditional versions prevent lost edits and concurrent first writes. Errors preserve the
  draft; an uncertain save requires an explicit reload before a subsequent mutation.
- Input size, account capacity, queries and write rate are bounded. Text is plain text.
- Desktop/phone, loading, empty, validation, conflict, unavailable and retry paths work.

## Design

Rust owns journal validation and the store port. A new D1 migration stores owner, wallet,
trade number, notes, tags, version and update time with account/wallet foreign keys.
A canonical trade snapshot is captured by Rust on creation and kept unchanged on note edits:
the wallet ledger retains only its newest 500 trades, so a journal must outlast that window.
The snapshot has exact fixed decimals; their canonical, bounded deserialization uses integer
arithmetic. Disconnecting the wallet cascades journal deletion. API trade references now
include full wallet IDs and trade numbers alongside their existing display IDs. Each
mutation uses a fresh version and a conditional write; deletion checks that version too.
An absent entry has no version. Account-owned wallet ledgers validate and capture the trade on creation; subsequent reads use
that stored snapshot; the client never supplies financial results.

Next proxies perform session/origin/shape checks only. Generated contracts expose limits,
entry types and safe errors. Entries are capped at 200 per account, notes at 2,000 Unicode
characters, and tags at five unique single-line values of 24 characters. Explicit saves and
deletes share the journal action allowance (30/minute and 200/hour), in addition to WRITE. Portfolio composes the existing Arc table, drawer, form
controls, badges and notices. No new service or paid infrastructure is needed.

## Steps and evidence

- [x] Inspect the checkout, architecture, portfolio/wallet stores, rate-limit conventions
      and existing Arc UI; create the branch from main and stop the old development server.
- [x] Rust domain, migration, D1 and memory adapters, routes and rate policies.
- [x] Generate/review contracts and implement thin web proxies/client helpers.
- [x] Portfolio Journal view and trade editor with failure recovery and focus handling.
- [x] Ownership/concurrency/validation tests, actual D1 statements, browser journeys.
- [x] Full checks/build/smoke, screenshots, affected docs and quality evidence.

## Validation and remaining work

- `pnpm install --frozen-lockfile`: passed after switching from the old watchlist branch.
- Installed free Arc Textarea and Tag input through the configured registry. Declined
  overwriting the existing motion tokens; replaced the new lucide import with the existing
  free Hugeicons mapping and removed the temporary dependency. The lockfile is unchanged.
- `cargo test -p dexera-api --test journal --locked`: 5 passed, including owner isolation,
  validation, concurrency, retention and disconnect behavior. Initial compilation required
  the existing typed UUID/schema convention and exact decimal deserialization. An initial
  test assumed the private account ID was public in `/v1/auth/session`; it now obtains the
  owner through the test store. Oversized JSON follows the API's existing safe 400 response.
- `node --test tests/harness/journal.test.mjs`: 5 passed over the actual migrations and
  exported Worker statements: owner checks, concurrent creates/updates, atomic capacity,
  stale versions after recreation, immutable snapshots and wallet cascades.
- `pnpm contracts:generate`: passed; reviewed generated routes/types/errors/limits and the
  four D1 statements in `contracts/reads.json`.
- `pnpm typecheck`: passed. The first web pass found `.next/dev/types` from removed routes
  on the old branch; moved that generated cache to `.artifacts/journal-previous-dev-types`.
- Initial full checks stopped on plan formatting and a collapsible Rust conditional; both
  were fixed. The first wasm build found a non-cloneable D1 handle and a typed-ID parser
  mismatch; each store now obtains its binding and uses the existing `parse` convention.
- `pnpm check`: passed (102 harness tests, 39 API-client tests, 370 Rust tests and 146 web
  tests), including both native and wasm Clippy, contract drift, docs, formatting and types.
  Log: `.artifacts/journal-check.log`.
- `pnpm build`: passed for the native workspace, Worker wasm and production Next app.
  Log: `.artifacts/journal-build.log`.
- `DEXERA_ARTIFACT_DIR=.artifacts/journal-browser pnpm smoke tests/e2e/journal.spec.ts
tests/e2e/wallets.spec.ts --workers=2`: 19 passed, including all six desktop/phone journal
  cases. Covers persistence, search, plain-text rendering, delete, focus/unsaved prompts,
  outages, cooldown, conflicting edits/deletes and authenticated same-origin proxies.
- Reviewed editor/list captures in `.artifacts/journal-screenshots/`. Layout assertions pass
  at 320, 390, 768, 1024 and 1440px, in dark neutral and light blue themes. Full-page captures
  include a very long background portfolio; subsequent captures use the viewport to show
  the actual drawer more clearly.
- Review found that the registry kept uncommitted tag text internally. Added optional
  controlled draft props so it counts as unsaved work and resets on explicit reload.
  The desktop/phone journey now checks Escape before Enter, keeping the draft and tag.
- Repeated `pnpm check` after that change: passed with the same counts. Rebuilt the production
  web app with `pnpm --filter @dexera/web build`: passed.
- `DEXERA_ARTIFACT_DIR=.artifacts/journal-browser-final pnpm smoke
tests/e2e/journal.spec.ts --workers=2`: all 6 passed. Reviewed the 14 viewport captures
  in `.artifacts/journal-screenshots-final/`, including light phone, dark desktop and list.
- Stopped the initial full smoke after 25 successful cases to fix that draft issue
  (`.artifacts/journal-smoke.log`); it is an interrupted run, not a successful full gate.
- Also found that asset View trades must switch back from Journal before focusing its
  History search. Fixed it after a second interrupted full run (`.artifacts/journal-smoke-final.log`).
  The final production web rebuild and `pnpm check` pass. The focused main journey
  (`pnpm smoke tests/e2e/journal.spec.ts --grep 'private trade notes' --workers=2`, artifacts
  `.artifacts/journal-navigation/`) passes on desktop and phone with that asset-link assertion.
- The first completed full smoke (`.artifacts/journal-verification/`) finished with 239
  passing cases and 4 failures: desktop live/exposure, desktop/phone wallet positions and
  the History keyboard path. Its traces showed that the time-driven venue was legitimately
  flat, while old tests required an open position; the keyboard test missed the new selector.
  Assertions now compare the API's actual positions with the rendered table/empty state,
  retain exposure checks for both states, await the journal read before comparing drawer
  contents, and explicitly verify the selector's focus before moving to Search.
- Focused correction run (`.artifacts/journal-regressions/`, three Portfolio files with
  `--grep 'labelled as simulated|connecting a wallet shows|shared period remains' --workers=2`):
  all 4 affected desktop/phone cases passed. No accounting/mock behavior or timeout changed.
- Final full smoke: `DEXERA_ARTIFACT_DIR=.artifacts/journal-complete pnpm smoke` passed
  all 243 cases on the production stack (desktop/phone), including the corrected regressions.
  Log: `.artifacts/journal-complete.log`.
- A log-privacy inspection of the focused run's `api.log`, `web.log` and `machine.jsonl`
  found none of the known saved/conflicting journal note texts.
- A final focus assertion reproduced two failures after a refused delete: the confirmation
  attempted to focus its now-disabled trigger. The return target now falls back to Notes
  when that button is disabled. Rebuilt the production web app, then ran
  `DEXERA_ARTIFACT_DIR=.artifacts/journal-focus-final pnpm smoke tests/e2e/journal.spec.ts
--workers=2`: all 6 journal cases passed, including both profiles' new failure-focus check.
  Original reproduction: `.artifacts/journal-focus-before/`. This focused follow-up is after
  the successful full 243-case run; it changes only the editor's focus-return predicate. The browser stack uses an actual local D1 with
  deterministic mock wallet history; it does not access real funds.

Setup uses the pinned Node/pnpm and locked packages.
No deployment is authorized by this implementation task.

## References

- [Architecture](../../../ARCHITECTURE.md)
- [Portfolio conventions](../../product/portfolio.md)
- [Backend guide](../../engineering/backend.md)
- [Frontend guide](../../engineering/frontend.md)
- [Arc skill](../../../.claude/skills/arc/SKILL.md)

The final `pnpm check` after the focus follow-up and documentation move passed with the same
102 harness, 39 API-client, 370 Rust and 146 web tests, and native/wasm Clippy. The completed
plan and affected links pass the documentation check.

## Arc review

- [x] Find/install: free registry Textarea/Tag input, existing table/drawer/dialog/controls;
      foundation and motion tokens remain shared, Hugeicons only.
- [x] Wire/compose: bounded real API data, controlled drafts, loading/empty/error/success,
      version conflicts, cooldown and deletion; feature CSS follows the portfolio layout.
- [x] Tokens/copy: no raw colors, heavy weights, decorative gradients or uppercase copy.
      Focus sweep reviewed: field border focus matches existing Input; buttons use shared
      foundation focus. Registry tag selection is an explicit picked state, not a focus glow.
- [x] Accessibility/React: labeled inputs, plain private text, no browser values in first
      render, async status, confirmed deletion/discard and tested focus return.
- [x] Responsive/motion: 320–1440px, dark/light and neutral/blue, touch removal targets,
      normal/reduced motion from registry. Full values remain in accessible names.

Manual screen-reader review, physical wallets/devices and production rollout remain outside
this local implementation evidence. There are no new dependencies, product workers or signing
permissions. The journal supports closed trades from currently linked wallets; it does not
add manually entered trades or a separate strategy domain.
