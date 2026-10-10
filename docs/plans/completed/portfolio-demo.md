# Portfolio demo V1

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Objective and scope

Help people understand their portfolio and the closed trades behind its results. Add a
responsive Portfolio section to the authenticated dashboard using deterministic fictional
records. No wallet, provider, order execution, storage or new backend service is introduced.

Sources: [product context](../../product/context.md), [architecture](../../../ARCHITECTURE.md),
[frontend](../../engineering/frontend.md), [Arc decision](../../decisions/0004-ui-library.md).

The shared checkout is used for concurrent Terminal work. This change lives in the isolated
`portfolio-demo` worktree on `feat/portfolio-demo`; it does not change that checkout's branch.

## Observable acceptance criteria

- Portfolio is reachable from the existing desktop and phone navigation and requires sign in.
- The fixed valuation date is visible. USD equity, realized and
  unrealized P&L agree with positions, closed trades, fees and every daily chart observation.
- Period changes update performance, equity/drawdown and trade statistics together. Current
  positions and current equity retain their snapshot meaning.
- History filters work together, reset correctly, and open a keyboard accessible detail with
  execution prices, size, fees and net result.
- Loading, empty, no matching trades, invalid/unavailable source and retry are verified by
  controlling the fixture response in browser tests, without product debug controls.
- No page overflow at 390, 768, 1024 or 1440px; dark/light themes, long content, keyboard and
  reduced motion remain usable.
- Repository checks, build and appropriate smoke tests pass with actual evidence recorded.

## Design and calculation decisions

Job: understand portfolio performance and inspect its contributing trades.
Primary action: open a trade detail (read-only).
Regions: Arc metric cards, line chart, sortable tables, segmented filters, drawer, skeleton,
empty state and inline alert.

The demo is a versioned static fixture asset, fetched and validated in the browser. UI-only
projections are deterministic and tested; they are not a production portfolio domain or an API
provider. Real records and authoritative financial calculations must later live in Rust.
The terminal's API provider policy remains unchanged. All demo records are public fictional
content and shared between visitors; no account data is embedded in the fixture.

[Detailed conventions](../../product/portfolio-demo.md) record period boundaries, costs,
drawdown sampling, positions and cash reconciliation. The snapshot is independent of the
terminal's hourly simulated account attachments; a future Rust domain must unify real sources.

## Steps and evidence

- [x] Inspect checkout, applicable docs and both Arc skills; create isolated worktree.
- [x] Search Arc and compare component guidance. `stat-card` is mentioned in metric-card's
      guidance but absent from the current registry; use metric-card with documented adaptation
      for currency precision if required.
- [x] Implement a versioned fixture, bounded loader, projections and seven arithmetic/validation
      tests. Every daily observation independently reconciles cash, paid fees and marked positions.
- [x] Compose Portfolio and minimal dashboard route/navigation integration. No API, migration or
      dependency changes. Existing Arc foundations and the terminal default route are preserved.
- [x] Verify browser behavior and failure states; pass repository checks, build and full smoke.
- [x] Update product conventions, architecture, frontend guide, quality evidence and UI sources.

Arc task:

- [x] 1. Find existing components for every region.
- [x] 2. Install metric-card, animated-counter, line-chart and sortable-data-table; retain one
      foundation import. Record source hashes and deliberate adaptations in UI-SOURCES.
- [x] 3. Wire documented props and deterministic data with exact currency precision.
- [x] 4. Compose page, spacing, loading, empty, filtered-empty, error and retry states.
- [x] 5. Review semantic tokens, sentence-case copy, type scale, neutral colors and surface borders.
- [x] 6. Run the Arc checklist and source sweep, fix failures and repeat: 390/768/1024/1440px,
      dark/neutral and light/blue, 44px controls, keyboard period/chart navigation, drawer focus
      return, reduced motion and long notes. Retained functional counter masks and chart stroke
      effects are registry behavior, not decorative page gradients. Resting cards have no shadows.

## Validation

Commands ran in the isolated worktree:

- `pnpm install --frozen-lockfile` passed.
- `pnpm exec shadcn add @uiarc/metric-card @uiarc/line-chart @uiarc/sortable-data-table`
  passed from `apps/web` with the host's network proxy. The direct attempt timed out; retrying
  preserved existing files. The registry-added unused icon dependency was removed with
  `pnpm remove lucide-react`, leaving package manifests and lockfile unchanged.
- `pnpm --filter @dexera/web typecheck` and `pnpm test:web` passed (42 tests, including seven
  Portfolio tests). The final unit run also checks an exit exactly on the opening boundary,
  symmetric half-cent rounding and zero normalization. Log: `.artifacts/portfolio-web-tests.log`.
- `pnpm check` passed formatting, architecture, docs, contract drift, types, 28 harness tests,
  24 API client tests, 42 web tests, Rust lint and Rust tests.
  Log: `.artifacts/portfolio-check.log`. No API changed, so contract generation was unnecessary.
- `pnpm build` passed the API Worker and Next production builds.
- `pnpm smoke tests/e2e/portfolio.spec.ts --workers=2` passed all eight desktop/mobile scenarios.
- `pnpm smoke --workers=2` passed all 52 tests in 2.8 minutes, with no skipped, flaky or failed
  tests. Report, screenshots, logs and local runtime evidence:
  `.artifacts/e2e-2026-10-10T18-27-22.251Z-95947/`.
- The Portfolio smoke was repeated after making screenshot captures wait for the drawer to
  settle, finish CSS transitions and use the correct phone viewport. All eight tests passed;
  application source and built assets were unchanged after the full smoke. Updated captures:
  `.artifacts/e2e-2026-10-10T18-32-05.936Z-97520/`.
- Final `pnpm check:docs`, `pnpm format:check` and `git diff --check` passed after completing
  the plan and updating its inbound links. A direct browser check of the production build confirmed the
  equity chart, totals and a 390px document width without horizontal overflow.

### Failures found and resolved

- An initial test assumed every period had negative drawdown. The seven-day fixture rises
  throughout; zero is correct. Replaced the assumption with an explicit decline example and
  independent period calculations, retaining the negative all-time drawdown assertion.
- A retry aborted an unread 503 response body. The loader now consumes the bounded body before
  reporting an HTTP failure. The unavailable, malformed and success sequence passes.
- A chart tooltip could remain outside the viewport after resizing. The chart clips its
  tooltips and bounds the SVG; the viewport regression test now passes at all four widths.
- An earlier global smoke overlapped a new web build, invalidating its served CSS chunk and
  causing 13 failures. Trace evidence identified asset aborts. Rebuilt once, kept the assets
  unchanged and reran the full suite successfully. Failed run retained at
  `.artifacts/e2e-2026-10-10T18-23-21.361Z-94739/`.

## Remaining limitations

This is a fixed, public, fictional snapshot. It has no wallet connection, import, persistence,
order authority or owner-specific portfolio. Daily drawdown excludes intraday losses; funding,
slippage, margin and liquidation are not modeled. Production accounting and source unification
remain Rust backend work, as recorded in the product conventions and quality status.

Browser coverage uses Chromium, including reduced-motion phone emulation; it is not physical
device testing or a complete accessibility audit. No remote CI, merge or deployment is claimed.

## Copy cleanup (2026-10-11)

Removed the calculation disclosure and its footer divider, cash reconciliation sentence,
drawdown/statistics explanations, redundant section subtitles and trade-detail formula.
Metric captions now keep only dates, counts and fee context. Placeholder demo notes are blank,
and the drawer shows notes only when populated. Calculation conventions remain in the product
documentation. No financial projection changed.

`pnpm --filter @dexera/web typecheck`, Biome on the affected feature and fixture, `pnpm check:docs`,
`git diff --check` and `pnpm --filter @dexera/web build` passed. Existing Portfolio smoke scenarios
passed all eight desktop/mobile cases, including error/retry, empty states and populated notes:
`.artifacts/e2e-2026-10-10T18-57-20.945Z-468/`. No new tests were added for this copy-only change.
The Arc review and screenshots confirm concise copy, retained labels/focus/states and no page
overflow at the four covered widths. The local preview was restarted on the same ports and D1.

## Presentation labels (2026-10-11)

At the owner's request, removed the Demo data badge and the same phrase from trade details;
the load failure now says Portfolio unavailable. The fictional source and its calculations
remain documented above. Updated existing browser assertions to match the requested labels.

Biome, documentation links, diff whitespace checks and the web production build (including
TypeScript) passed. All eight Portfolio browser scenarios passed:
`.artifacts/e2e-2026-10-10T19-20-57.894Z-1912/`. Refreshed the local preview with the new build.
