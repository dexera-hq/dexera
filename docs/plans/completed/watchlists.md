# Account watchlists

Owner: Dexera maintainers | Reviewed: 2026-11-28

## Objective and scope

Add Favorites and named watchlists to the terminal. People add/remove markets, create,
rename and delete custom lists, see current prices and 24-hour changes, and open a market
in the existing chart. Lists persist per account in D1 and survive browser/device changes.
No trading, signing, background workers or paid infrastructure.

## Context and decisions

- [Architecture](../../../ARCHITECTURE.md), [frontend](../../engineering/frontend.md),
  [backend](../../engineering/backend.md), [Arc skill](../../../.claude/skills/arc/SKILL.md).
- Store one bounded document per account (10 lists including Favorites, 50 markets each).
  A conditional revision update prevents one tab overwriting another. Reads never create rows;
  only explicit edits write, and price refreshes never write D1.
- Favorites is always first and cannot be renamed/deleted. List IDs remain stable on rename.
- Read selected-list prices in a batch through `MarketData::last_prices`, reusing the
  Hyperliquid catalog/mid caches without candle reads or one stream per market. Refresh only
  while the panel and document are visible. Missing/delisted prices remain explicitly unavailable.
- Compose existing free Arc controls, market search and sortable table; use the terminal's
  existing market-selection callback rather than navigating or creating another chart.

## Acceptance criteria

- Favorites starts empty without a D1 write. Create/rename/delete and market add/remove persist
  after reload; a second signed-in browser can read them.
- Another account cannot read or replace these lists; malformed documents, duplicates and
  exceeded limits are rejected. Concurrent edits receive 409 instead of losing changes.
- Selecting a market changes the chart; prices and signed 24-hour changes use the configured
  market provider. Failed reads retain the list and expose retry/unavailable states.
- Desktop/phone, keyboard, empty/loading/error states and long list names work without page overflow.
- Generated contracts, static checks, meaningful Rust/client/browser tests and builds pass.

## Steps and evidence

- [x] Rust domain, owner-scoped memory/D1 stores and new migration.
- [x] Generated contracts, client methods and thin Next routes.
- [x] Terminal panel with Arc controls and batch price refresh.
- [x] Isolation, concurrency, validation, persistence and failure verification.
- [x] Update architecture, API/frontend guides, UI sources and quality evidence.

## Validation

Completed so far:

- `cargo test -p dexera-api --test watchlists --locked`: 5 passed (owner isolation, mutations,
  validation/limits, no-op saves, concurrent first writes, quotes and outages).
- `pnpm contracts:generate`: generated diff reviewed; adds the watchlists schemas/routes,
  limits and error responses, without changing existing market wire types.
- `pnpm check`: passed (formatting, architecture, documentation, contracts, type checks,
  harness/client/web/Rust tests, native and wasm Clippy).
- Initial prerequisites: the checkout retained generated Next types for removed settings/profile
  routes. Moved `.next/dev/types` to ignored `.artifacts/watchlist-review/previous-dev-types`;
  type generation/type checking then passed. Node was 22; installed the pinned 24.21.0.
- Initial `pnpm build` failed because installed worker-build 0.8.7 did not match worker 0.9.0.
  `node scripts/cloudflare.mjs install-worker-build` installed the locked 0.9.0 toolchain.
- One initial `pnpm test:client` run failed the existing 10 ms timeout case, as previously
  recorded by the real-demo-prices plan. The next full client run and `pnpm check` passed
  without changing that test or its timeout. Both new client cases passed in every run.
- `pnpm build`: passed after setup, then passed again for the final implementation. Logs:
  `.artifacts/watchlist-review/build.log`.
- `pnpm exec playwright test tests/e2e/watchlists.spec.ts tests/e2e/terminal.spec.ts --workers=2`:
  22 passed. Logs: `.artifacts/watchlist-review/browser.log`; run artifacts:
  `.artifacts/e2e-2026-11-28T15-08-30.745Z-29468`.
- The first browser launch failed to resolve `@dexera/api-client` from root-level tests.
  The new spec now imports the generated constants by their repository path, as the root is
  not a dependency consumer. No application transport was changed for this test repair.
- Visual review found a cramped Remove header and tall mobile rows. Put removal beside the
  quote in a two-column table; retain the existing Arc responsive table behavior. Keep action
  buttons focusable while pending and return deletion focus to New list, which stays mounted.
- `pnpm exec playwright test tests/e2e/watchlists.spec.ts --workers=2`: 6 passed after those
  refinements, including D1 races at revisions zero and one, and the delete focus assertion.
  Logs: `.artifacts/watchlist-review/browser-final.log`; run artifacts:
  `.artifacts/e2e-2026-11-28T15-11-40.134Z-34518`.
- Final screenshots reviewed at 320px/dark and 1440px/dark, with both themes captured at all
  five widths. Extracted images: `.artifacts/watchlist-review/watchlist-*-final.png`.
- Final `pnpm check` passed after all implementation/test/documentation refinements. Log:
  `.artifacts/watchlist-review/check-final.log`. Generated `next-env.d.ts` was restored to the
  tracked dev-path convention after verification, leaving no unrelated generated-file diff.

### Browser QA inventory

- Favorites star on/off; add a market through search; row opens the same chart.
- Create, inline rename, select, remove a market, confirm deletion, reload persistence.
- Stale edit from a second client is refused; explicit reload retains that client's markets.
- Quote failure keeps saved markets, displays delayed/unavailable state and recovers via Retry.
- Anonymous reads, cross-origin writes and duplicate query parameters are refused.
- Long names at 320/390/768/1024/1440px, dark/neutral and light/blue, including a keyboard
  search-open/Escape/focus-return check. Capture screenshots and measure page/selector bounds.
- Regressions: existing desktop/phone Terminal suite, including chart gestures and storage.

## Remaining risks

Whole-document concurrency intentionally asks the losing editor to reload and retry, rather
than merging edits silently. Price refresh is periodic, not a tick feed. No remote deployment
or production migration is implied by local verification.

## Arc task

- [x] Find: existing free select, input, button, inline-edit, confirm-morph, dialog,
      market-search and sortable-data-table cover the panel.
- [x] Install: installed sources already cover this feature; no dependency or registry install.
- [x] Wire: real account data and promise-returning callbacks.
- [x] Compose: terminal tool panel with every state.
- [x] Style and copy: semantic tokens, sentence case and responsive layout.
- [x] Review: Arc checklist, type check, formatting and browser checks. Automated sweeps found
      no raw colors, custom focus rings, decorative gradients, uppercase transforms or heavy text.
      Existing Arc components own motion/reduced motion. The shared table's only addition is the
      optional minimum-width layout prop, with its original default preserved.
