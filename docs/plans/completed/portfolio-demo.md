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

## Unified portfolio line charts (2026-10-11)

Performance and asset small multiples now reuse the installed free Arc Line chart renderer.
Equity, Unrealized and Drawdown use its bounded monotone smoothing; Realized and per-asset
P&L hold values in steps until the next closing date. Local documented extensions preserve
shared/independent scales, the separately scaled portfolio context and one synchronized date
control. The former feature-owned SVG renderer and its chart styling were removed. No
fixture, calculation, dependency or API changed; overview KPI sparklines remain static.

Validation performed:

- `pnpm typecheck`, `pnpm check` and `pnpm build` passed. The check includes 66 web tests.
- `pnpm --filter @dexera/web build` and
  `pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-scroll.spec.ts --workers=2`
  passed against the final application source: 18 desktop/mobile scenarios, including pointer,
  touch and keyboard synchronization, animated scales and ordering, unchanged context scale,
  comparison, error/retry, empty states and widths from 320 to 1440px.
- Initial browser tests passed, but screenshot review caught clipped negative value ticks in
  a compact 40px gutter. Restored Arc's 48px gutter and thinned dates for narrow plots; added
  label-bounds assertions to the existing asset test, rebuilt and reran all 18 scenarios.
- Final dark desktop, light mobile and Performance comparison captures were visually reviewed.
  Report and captures: `.artifacts/e2e-2026-10-11T14-24-27.770Z-16020/`.
- Arc review, Biome, documentation links and `git diff --check` passed. The black-and-white
  product theme was checked in both modes; alternate accent colors are outside this design.

Verification is local Chromium, including touch and reduced-motion emulation. Physical devices,
remote CI and deployment were not exercised. The fictional-data boundary above still applies.

## Semantic color follow-up (2026-10-11)

Added the owner's requested meaningful colors across the existing portfolio: gain/loss amounts
and curves, drawdown, fees, equity, comparison context, statistics, tables and the trade drawer.
Long/short direction uses a separate blue/violet distinction, never a profit/loss assumption.
Zero and unavailable results stay neutral; signs, labels and dashed references remain. The
portfolio colors derive from Arc tokens in a scoped CSS module. Animated counters expose a
semantic color variable with their original default. ADR 0004 and the project guidance record
this explicit exception to the previous monochrome portfolio convention.

`pnpm typecheck`, `pnpm check` and `pnpm --filter @dexera/web build` passed. Final browser check:
`DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-scroll.spec.ts tests/e2e/portfolio-waterfall.spec.ts --workers=2`
passed all 22 scenarios. Alternate ports preserved the existing development preview. Dark
and light captures, including phone layouts, were visually reviewed in
`.artifacts/e2e-2026-10-11T15-28-51.929Z-20472/`.

A Chromium computed-color/Canvas check of the seven colored text roles against the portfolio
surface (including flat-trend opacity) initially found insufficient light-theme contrast for
blue and dimmed amounts. Foreground mixing corrected these. Final minimum ratios are 4.92:1
dark and 4.85:1 light; results are in `.artifacts/portfolio-color-contrast.json`. The check covers
the product's neutral accent, not arbitrary user-selected accents or a full accessibility audit.
Final formatting, documentation and diff checks passed. No financial calculations or API changed.

## Long/short color follow-up (2026-10-12)

At the owner's request, Long labels and exposure bars now use green; Short uses red across
positions, history, contribution lists, exposure and the portaled trade drawer. P&L remains
colored by its own result, so a winning short still has green P&L and a losing long red P&L.
Only four CSS token references changed; equity and comparison colors are unchanged.

Biome on both stylesheets, `pnpm typecheck`, `pnpm check:docs` and `git diff --check` passed.
A Chromium computed-style check verified side labels, exposure bars and independent P&L
colors in page/drawer contexts in both themes. No new tests or full browser-suite rerun were
needed for this CSS-only adjustment; the earlier 22-scenario evidence predates this follow-up.

## Consistent view selectors (2026-10-12)

Arc MCP confirmed the free Segmented control API and keyboard/motion behavior. Six selectors
already used the installed component: period, equity units, asset order, asset scale, trade
side and trade result. Performance now uses the same component for Equity, Realized,
Unrealized and Drawdown. Removed its feature-owned Radix tabs and underline; retained the
four animated value summaries in a static definition list. The chart selector occupies the
chart toolbar beside Compare, with native Arc scrolling on narrow widths. Binary settings
and the waterfall's data-point selection keep their existing controls.

No new dependencies or registry modifications. Updated the browser selectors to native
pressed buttons and strengthened checks for all seven controls, one selected/tabbable option,
Home/End navigation, visible keyboard selection under horizontal overflow, and summary layout.
The existing waterfall navigation assertion was updated to the previously requested movement
order (gains followed by unrealized change).

Validation:

- `pnpm typecheck`, `pnpm --filter @dexera/web build`, scoped Biome, `pnpm check:docs`,
  Markdown formatting and `git diff --check` passed.
- `DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-waterfall.spec.ts tests/e2e/portfolio-scroll.spec.ts --workers=2`:
  27 passed; the mouse-only hover regression intentionally skips the phone project. Coverage
  includes desktop/mobile, responsive layouts, keyboard navigation, comparison availability,
  filtering, trade drawers, loading/error/empty states and prior chart hover regressions.
- Visually reviewed the Performance dark desktop and light phone captures in
  `.artifacts/e2e-2026-10-11T19-40-57.023Z-57538/`. All four values remain readable; the narrow
  selector scrolls within the panel and Compare wraps below it.

## View-selector scope and radius correction (2026-10-12)

The owner clarified that Performance must retain its four interactive value tabs. Restored
the Radix tabs, sliding underline, chart title and responsive two-column layout, keeping the
existing semantic colors and comparison behavior. The other six selectors continue to use
Arc Segmented control. Their square appearance came from Portfolio's 10px control-radius
override. A scoped feature CSS class restores Arc foundation's 1.125rem radius only for these
selectors; Arc derives the inner selection radius itself.

Validation:

- Typecheck, web production build, scoped Biome, documentation checks and diff whitespace
  checks passed.
- The same four Portfolio browser suites passed: 27 passed, one mouse-only test skipped on
  mobile. Checks confirm six native segmented controls with 18px outer / 14px inner radii,
  four Performance tabs, keyboard selection, comparison, responsive layout and failure states.
- Reviewed Performance captures in dark desktop and light mobile from
  `.artifacts/e2e-2026-10-11T19-48-49.889Z-59355/`.
- A full-page automated capture briefly omitted a segmented control's contents. Direct
  Playwright CLI captures on the local development page confirmed that period and equity-unit
  controls render their labels, selection and restored radii correctly:
  `portfolio-rounded-period.png` and `portfolio-rounded-units.png` in the same artifact directory. Local account verification automatically
  navigated on the last digit; an additional submit click timed out after successful navigation.

## Match the live Segmented control reference (2026-10-12)

A direct browser comparison with the public Arc preview found that restoring the radius alone
was insufficient: Portfolio inherited 44px buttons (52px overall), while Arc uses 36px buttons
inside a 44px frame. Dexera's dark theme also replaced Arc's surface and border contrasts.
The scoped selector class now restores those dimensions and Arc foundation's neutral dark
surface, muted surface, foreground and border tokens. The shared component source and spring
motion remain unchanged; Performance retains its value tabs.

Removed old asset-toolbar overrides that stretched segments, reduced their horizontal padding
and forced a taller height on touch devices. The controls now use Arc's intrinsic sizing and
native overflow behavior. The requested reference uses 36px individual buttons inside the
44px frame, rather than the prior 44px individual touch targets.

Compared live dark reference/local captures and the light mobile asset selector in
`.artifacts/segmented-reference/`. An initial local capture still had stale HMR styles;
reloading confirmed the new 44px frame and matching contrast. An initial browser run passed
11 tests and exposed the remaining asset-toolbar touch height override; that override was
removed before rerunning the affected suites.

Final validation: web production build, typecheck, scoped Biome, documentation links,
Markdown formatting and diff whitespace checks passed.
`DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-assets.spec.ts --workers=2`
passed all 18 desktop/mobile tests, including the six selectors' exact 44px/36px dimensions,
keyboard and filter behavior, responsive Performance layout and loading/error/empty states.

## Remove duplicate overview cards (2026-10-12)

At the owner's request, removed the Portfolio value, Realized P&L and Unrealized P&L overview
cards and their decorative sparklines. Performance's existing four value tabs now provide the
primary summary, directly below the date range and shared period selector. Removed the orphaned
Overview heading, feature-only component/styles and metric loading placeholders. The reusable
Arc metric-card and sparkline components remain installed.

Validation:

- Typecheck, web production build, scoped Biome, documentation links, Markdown formatting and
  diff whitespace checks passed.
- `DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-scroll.spec.ts --workers=2`:
  14 passed, covering desktop/mobile layout, Performance tabs and comparison, period/filter
  behavior, scrolling, loading, error/retry and empty states.
- Directly reviewed desktop and 390px mobile captures in
  `.artifacts/portfolio-without-overview/`. Performance is the first analytics block and its
  heading is visible in the initial viewport.
