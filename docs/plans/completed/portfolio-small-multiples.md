# Portfolio asset small multiples

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Objective

Adapt the public [Arc Small multiples preview](https://uiarc.dev/components/blocks/small-multiples)
for Realized P&L by asset, including synchronized scrubbing, scale transitions, animated sorting,
the portfolio context line and flat-trend dimming. Support choosing at most eight assets.
Keep the other Portfolio sections and accounting conventions intact.

## Completed scope and acceptance

- Inspect the public preview, MCP documentation and existing frontend boundaries.
- Compose the installed Arc controls and free switch with feature-owned chart geometry.
- Keep all series on one date, preserve negative values and zero baselines, and report recent
  change in dollars rather than growth from a zero or negative P&L baseline.
- Accept a bounded, fully marked asset catalog in the existing demo loader, without adding
  invented assets to the fixture. Derive selection from that catalog and enforce the eight cap.
- Verify mouse, touch, keyboard, reduced motion, shared and independent scales, sorting,
  selection limits, empty/negative data, failure recovery and 320–1440px containment.
- Update product, frontend, source and quality documentation; record actual commands and
  remaining limitations here before marking complete.

## Evidence

Implemented in `asset-performance.tsx`, its CSS module and pure data helpers. The demo loader
now accepts a catalog of at most 32 fully marked symbols instead of fixing it to three. Its
chronology, safe integer, fee, equity and provenance checks remain in place. The initial
implementation kept the fixture unchanged. The initial eight rank by absolute P&L; sorting never replaces the
selection. The dim state excludes zero-net round trips and keeps faded text readable.

The public preview DOM and documented interaction contract were read. A combined DOM
interaction/screenshot call timed out, but recovering the tab through the native accessibility
wrapper confirmed that Shared had applied. Native controls then verified Independent, Growth,
the dim switch and Home moving every panel to October 2024. Native screenshots showed the
layout and controls. A later CDP pointer command also timed out; exact pointer timing against
the Pro preview was not measured. No gated source was accessed.

- Installed the free Arc switch via `pnpm exec shadcn add @uiarc/switch --yes`, then pinned
  `@radix-ui/react-switch` to 1.3.8. Removed its local focus outline override so foundation
  keyboard focus remains visible. Reused the installed segmented control, popover, checkbox,
  button, animated counter and motion tokens.
- First typecheck found three test-fixture mark lookups that needed non-null assertions after
  opening the catalog type; the fixture validation already proves these marks exist. Fixed
  them without changing arithmetic expectations.
- `pnpm test:web`: all 51 tests pass, including new catalog-validation, capped-selection,
  negative-domain and zero-net-round-trip cases.
- First full targeted browser run: 19 passed, three failed. Tapping a chart after keyboard
  focus cleared the selected date on blur; blur now clears only when focus moves outside the
  charts. The touch coordinate also needed to refer to the chart's left edge at phone width.
  A Flat-count selector matched both cards and the accessible table; scoped it to the cards.
  Artifacts: `.artifacts/e2e-2026-10-11T07-14-17.365Z-68069/`.
- The next four small-multiple cases passed:
  `.artifacts/e2e-2026-10-11T07-18-02.235Z-68755/`. Visual review then aligned the compact Total
  counter, rounded chart domains and preserved text contrast while dimming. Additional browser
  checks sample actual FLIP positions and exercise horizontal and vertical touch gestures.
- Final `pnpm --filter @dexera/web build`: passed.
- Final `pnpm check`: passed, including formatting, docs/import/contract checks, TypeScript,
  harness/client/web tests and Rust clippy/tests. Log:
  `.artifacts/portfolio-small-multiples-check.log`.
- Final command:
  `DEXERA_API_PORT=23846 DEXERA_WEB_PORT=23847 pnpm smoke tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio.spec.ts tests/e2e/portfolio-scroll.spec.ts tests/e2e/portfolio-waterfall.spec.ts --workers=2`.
  All 22 passed, no skipped or flaky cases; no uncaught browser errors or failed requests.
  Artifacts: `.artifacts/e2e-2026-10-11T07-22-18.752Z-70745/`.
- Inspected final dark desktop, light phone and eight-panel screenshots. Arc token, copy,
  focus and motion checks pass; chart axis labels retain compact 9–10px sizing for the small
  plot gutter. Overview KPI cards, Performance and the P&L waterfall stay unchanged.

- Restarted the owned production preview on `127.0.0.1:22847`, preserving its local D1
  directory. Health, the existing test account's password sign-in and authenticated Portfolio
  return HTTP 200; the Portfolio heading is present with no authentication redirect.
  The app panel open request was queued; browser test screenshots are the visual evidence.

## Eight-asset fixture follow-up

Added BNB, AAVE, AVAX, LINK and UNI at the owner's request, with daily marks across the same
61 dates and four closed trades each. The original 21 executions and BTC/ETH/SOL marks are
unchanged. The eight panels now appear by default with positive, negative and recently flat
results. There are 38 closed trades in all, 26 in the selected 30-day period and nine in seven
days. The product document records the updated reconciled totals.

- `pnpm check`: passed, including all 51 web unit tests and independent daily reconciliation.
  Log: `.artifacts/portfolio-eight-assets-check.log`.
- `DEXERA_API_PORT=23846 DEXERA_WEB_PORT=23847 pnpm smoke tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio.spec.ts tests/e2e/portfolio-scroll.spec.ts tests/e2e/portfolio-waterfall.spec.ts --workers=2`:
  all 22 passed, with no skipped or flaky cases. Artifacts:
  `.artifacts/e2e-2026-10-11T07-40-20.525Z-79865/`.
  Tests use the existing production application build with the updated public JSON fixture.
- Inspected the eight-panel dark desktop and light phone screenshots: four and two columns,
  respectively. The nine-asset override continues to exercise the selection cap, and tests
  still cover hover, touch, keyboard, scale/sort transitions, empty data and source failures.
- The running preview returns the eight-asset JSON with HTTP 200. Refreshed its existing
  in-app browser tab and confirmed Assets 8/8 and all five additional curves.

## Independent scale default

Independent scales now initialize the asset charts so smaller P&L variations remain visible.
Updated the existing browser scenario to assert that initial selection and exercise the
animated transition to shared scales and back. `pnpm format:check`, `pnpm typecheck`,
`pnpm --filter @dexera/web build` and
`DEXERA_API_PORT=23846 DEXERA_WEB_PORT=23847 pnpm smoke tests/e2e/portfolio-assets.spec.ts --workers=2`
pass (four browser cases across desktop and phone). Restarted and refreshed the production
preview on port 22847; its Independent control is selected.

## PR 139 base integration

Merged `origin/main` at `bd35710` to resolve PR 139's conflicts. Combined the Portfolio and
Alerts architecture/product documentation, retained Select 2.3.8 and Switch 1.3.8, and
regenerated the lockfile with `pnpm install --lockfile-only --ignore-scripts`. The shared
switch keeps main's control-radius token and the Portfolio branch's visible keyboard focus.

`pnpm install --frozen-lockfile --ignore-scripts`, `pnpm format:check`,
`pnpm check:architecture`, `pnpm check:docs`, `pnpm typecheck`, `pnpm test:web` (66 tests),
`pnpm build:api` and `pnpm --filter @dexera/web build` pass.
`DEXERA_API_PORT=23846 DEXERA_WEB_PORT=23847 pnpm smoke tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-scroll.spec.ts tests/e2e/alerts.spec.ts --grep 'asset |portfolio scrolling|the alert form|control center details|the account menu opens' --workers=2`
passes 11 browser cases. The collapsed-sidebar case intentionally skips phones, which have
no sidebar to collapse. No failed or flaky cases. Artifacts:
`.artifacts/e2e-2026-10-11T08-00-10.770Z-88931/`. The production preview was restarted with the
merged build and its existing local data.

## Consistent hover opacity follow-up

On 2026-10-12, asset panels gained the Equity change waterfall's hover emphasis: the hovered
chart and readings stay at 100% opacity, other panels fade to 28%, and leaving restores the
flat-trend preference. Trade actions remain opaque. Touch does not latch the effect, keyboard
scrubbing clears it, and reduced motion skips the transition. Existing Arc Line chart and
Motion components are reused without registry changes.

Validation: `pnpm typecheck`, `pnpm check:docs`, `pnpm --filter @dexera/web build`, scoped
Biome checks and `git diff --check` passed.
`DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio-assets.spec.ts --workers=2`
passed all six desktop/mobile cases, including hover transfer, restoration with the flat switch
on/off, touch, synchronized cursors, selection limits, empty trade data and responsive widths.
Dark and light hover screenshots were visually reviewed in
`.artifacts/e2e-2026-10-11T18-48-50.186Z-40755/`.

The subsequent flat-trend adjustment uses the same 28% opacity as hover dimming, replacing
65%. Hovering a flat panel still restores full opacity. The same six browser cases passed
again with exact 28% assertions for flat content, along with typecheck, the web production
build and scoped Biome checks.

## Remaining limits

This remains a presentation over the existing fictional fixture. No backend, authoritative
accounting, API contract or execution authority was added. Browser tests use local Chromium
and phone emulation; no physical-device or deployment result is claimed.
