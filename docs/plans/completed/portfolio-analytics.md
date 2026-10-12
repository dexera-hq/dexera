# Portfolio analytics

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Objective

Extend the existing fictional portfolio with useful trade and exposure analytics, using the
user-selected public Arc block previews as interaction references. Preserve the concise UI
copy, authentication boundary, existing accounting and public fixture. No API, real funds,
wallet integration or forecasting is in scope.

## Acceptance

- Three non-interactive KPI cards remain above Performance, whose selector combines Equity,
  Realized, Unrealized and Drawdown. This replaces the initial KPI drilldown after owner feedback.
- A realized P&L waterfall reconciles gross winning/losing results, fees and net P&L;
  selecting a movement reveals its trades and can open the existing trade drawer.
- Asset performance has synchronized dates, shared/independent scales and actionable trade links.
- Profit factor, average result, payoff, holding time and current long/short notional are
  calculated from the fixture, with meaningful empty and no-loss states.
- All periods agree with existing start-exclusive/end-inclusive accounting; mobile, keyboard,
  reduced motion, failure/retry and both themes remain usable.

## Sources and decisions

- Public Arc previews: [KPI drilldown](https://uiarc.dev/components/blocks/kpi-drilldown),
  [MRR waterfall](https://uiarc.dev/components/blocks/mrr-waterfall),
  [small multiples](https://uiarc.dev/components/blocks/small-multiples).
- Read all ten requested references. Native Chrome inspection verified KPI expansion and
  region switching; waterfall movement selection and period switching; small-multiple scale
  and sort switching. In-app browser actions timed out; native Chrome accessibility worked.
- Recompose the observed patterns with installed free Arc primitives and feature-owned SVG,
  as explicitly requested; no gated source accessed. Keep shared semantic tokens and Hugeicons.
- Forecast, cohort retention, journey flow and connected scatter do not fit this small daily
  trade ledger. No synthetic risk, funding, margin or intraday measures will be invented.
- Profit factor uses positive/negative **net** closed results, consistent with the win rate.
  The waterfall uses **gross** results and subtracts fees once.

## Steps and evidence

- [x] Inspect checkout, docs, models, existing gates and public references.
- [x] Implement bounded presentation calculations and interaction components.
- [x] Test accounting identities, sparse outcomes and actual browser interactions.
- [x] Update product/UI-source/quality docs. Local preview restart recorded below.

## Validation

- `pnpm --filter @dexera/web test`: 46 passed, including four new analytics tests. Reconciles
  every period's waterfall and asset/dimension totals, fees turning gross wins into net losses,
  both legs of hedges, empty samples and absent winning/losing denominators.
- `pnpm --filter @dexera/web build`: passed after correcting the required empty-state
  description prop. No backend or API contract change.
- `pnpm check`: passed (format, architecture, docs, contracts, types, harness/client/web tests,
  Rust lint and tests). Arc sweeps found no new raw colors, heavy type, hidden focus or overflow.
- `pnpm smoke tests/e2e/portfolio.spec.ts --workers=2`: 10 passed, desktop and reduced-motion
  phone. Final artifacts: `.artifacts/e2e-2026-10-10T20-20-05.884Z-16625/`.
- The first browser pass had four failures caused by two ambiguous test selectors: the
  line chart's accessible data table was counted with the breakdown, and an asset filter
  action matched the old trade-opener expression. Both were scoped to their named tables;
  the real interactions and assertions were preserved. Failed artifacts:
  `.artifacts/e2e-2026-10-10T20-16-25.775Z-13724/`.
- Visually inspected desktop and phone screenshots for KPI details, waterfall, asset panels,
  exposure, default overview and the complete light/blue mobile page. Widths 390, 768, 1024 and
  1440 pass the no-horizontal-overflow check. Every new chart supports keyboard access.
- Registry: `pnpm exec shadcn add @uiarc/sparkline --yes` with `NODE_USE_ENV_PROXY=1` succeeded;
  no dependencies changed. Source and adaptations are in UI-SOURCES.
- Restarted the owned production preview on `127.0.0.1:22847`, retaining its existing local
  D1 directory. Health, existing test-account password sign-in and the authenticated Portfolio
  page return 200; the Portfolio heading is present and no sign-in redirect remains. The
  initial Python cookie-jar probe omitted Secure cookies over HTTP; explicitly forwarding
  the returned cookie on this loopback-only check confirmed the page, matching browser behavior.

## Remaining boundaries

Daily fictional data and source/account isolation remain as described in the product document.
No remote CI, publication, wallet or deployment is claimed.
The selected block interactions are adapted; the UI is not a pixel-identical Pro-source copy.

## Follow-up: one Performance chart and bounded page scrolling

The owner found the three expanded KPI views redundant with the overview. Removed their
buttons, arrows, expanded panels, focus-return state and unused asset/side breakdown code.
The existing cards and sparklines stay visible. Performance now selects all four measures,
with cumulative period-net results for Realized, daily marked results for Unrealized and
percentage formatting only for Drawdown. Trade-contributor and asset-history actions remain.

The empty scrolling region was reproduced before the fix. At a 900px viewport height, the
desktop document was 3,452px tall at 1024px width and 2,500px tall at 1440px width even though
the dashboard already had its own scroll container. Absolute screen-reader labels in the
chart, exposure table and search field used the document body as their positioning context
and escaped that container. Giving the dashboard content `position: relative` kept those
labels accessible inside the container and reduced document height to 900px at both widths.
No global overflow suppression or arbitrary page height was added.

- Baseline regression: two failures reproduced the document overflow in
  `.artifacts/e2e-2026-10-10T20-46-24.156Z-22139/`. A separate browser diagnostic confirmed the
  containing-block change removed it before changing the stylesheet.
- `pnpm --filter @dexera/web build` and `pnpm check`: passed.
- `pnpm smoke --workers=2`: 54 passed, two failed in the new keyboard test. It programmatically
  focused an unselected segment while arrows use the selected segment's index. Corrected the
  test to start from the selected, tabbable segment and move left through Unrealized and
  Realized. No production-code change was needed. All 44 non-Portfolio scenarios passed.
  Artifacts: `.artifacts/e2e-2026-10-10T20-50-16.835Z-23212/`.
- `pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-scroll.spec.ts --workers=2`:
  all 12 passed after the keyboard-test correction, on the same production build.
- The phone screenshot exposed a separate narrow-layout issue: the four-segment control's
  intrinsic width exceeded Performance's inner grid width. Allowing that grid child to shrink
  keeps the selector inside the panel, with Arc's existing horizontal track on narrow screens.
  The browser test now checks panel contents against its padded bounds as well as page width.
  Rebuilt and repeated the targeted suite: all 12 passed. Final artifacts:
  `.artifacts/e2e-2026-10-10T20-55-58.061Z-25128/`. Final format and documentation checks pass.
- Visually inspected the static KPI row, consolidated Performance selector and the final
  visible trade at the bottom of desktop and phone screenshots. Arc token, type, copy and
  focus sweeps passed for the changed UI.
- The scroll regression checks the actual last section at 390, 768, 1024 and 1440px, all three
  periods, empty search results, restored results and the collapsed sidebar.
- Restarted the owned preview at `127.0.0.1:22847` with its existing D1 directory. Health,
  test-account sign-in and authenticated Portfolio return 200; no sign-in redirect remains.

## Follow-up: Metrics dashboard for Performance

The owner specifically requested the Performance section, with Equity, Realized, Unrealized
and Drawdown, to follow the public Metrics dashboard preview. The existing three overview
cards remain non-interactive. Other analytics and the shared period control retain their layout.

The section now has four value tabs, a sliding underline, one chart and a Compare checkbox,
composed from installed free Arc counters, checkbox, line-chart and motion tokens with the
existing Radix tabs dependency. Tabs become a two-by-two grid below 640px of panel width;
smaller type preserves four columns at intermediate widths, and the phone plot is 168px tall.
The web-traffic lists and simulated export action are outside this trading chart's scope.

Previous-period comparisons use complete adjacent daily windows, actual absolute equity and
marked open P&L, independent realized baselines and independent drawdown peaks. Both dates and
ranges are available in the readout and legend. Incomplete prior windows and all history show
a disabled Compare control with an explanation. No previous observations are fabricated.

- Public reference: native Chrome verified metric selection, Compare, range selection and
  the mobile preview. Arc MCP returned public metadata for Metrics dashboard and line-chart.
  In-app browser access timed out and native screenshots were blank; no pixel-identical
  reference match is claimed. No gated source was accessed or new dependency added.
- `pnpm --filter @dexera/web test`: 49 passed, including three new tests for adjacent-window
  accounting, independent drawdown peaks, missing history and boundary-date trade results.
- `pnpm check`: passed, including formatting, architecture/docs/contracts, types, all unit
  suites and Rust lint. The final responsive type refinement also passed Biome and a rebuilt
  Next production bundle.
- `pnpm --filter @dexera/web build`: passed.
- Initial targeted browser run: 13 passed, one failed on a 390px comparison resize. The
  diagnostic rerun reproduced a 595px document width caused by the screen-reader table's
  minimum intrinsic width, despite its one-pixel CSS width. Artifacts:
  `.artifacts/e2e-2026-10-10T21-29-03.686Z-30842/` and
  `.artifacts/e2e-2026-10-10T21-30-25.994Z-31290/`.
- Fixed the chart table's containing wrapper rather than hiding document overflow. The native
  table retains its semantics and rows for assistive technology. Both tooltip dates wrap
  within the existing tooltip on phones. The scroll test now enables comparison too.
- Final `pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-scroll.spec.ts --workers=2`:
  all 14 passed on desktop and reduced-motion phone. Tests verify complete/incomplete prior
  windows, comparison values and units, keyboard tabs/chart, contained tab values at 390,
  768, 1024, 1280 and 1440px, and the existing load/failure/empty/scroll paths. Artifacts:
  `.artifacts/e2e-2026-10-10T21-33-21.221Z-32810/`.
- Visually inspected final dark desktop and light phone comparison screenshots, the overview
  and the desktop scroll endpoint. Arc token, copy, focus and responsive checks passed.
- Restarted the owned production preview on `127.0.0.1:22847` with its existing local D1
  directory. Health, existing test-account password sign-in and authenticated Portfolio return
  200; the Portfolio heading is present with no auth redirect. Final docs and diff checks pass.

## Follow-up: MRR waterfall for P&L breakdown

The owner requested the MRR waterfall's layout, hover and animation specifically for P&L
breakdown. The block now has a net-result headline, three gross/fee summaries, an axis-labelled
floating bridge and a trade contributor panel. The shared period selector remains authoritative;
USD / % of equity switches the chart's units against the opening equity of that period.
No accounting, other analytics, API, fixture data or execution authority changes.

Installed free Arc animated-counter and segmented-control provide the numeric and unit-control
motion. Feature-owned SVG geometry animates bars, connectors and labels, including its first
appearance. Mouse hover previews details, click/tap pins them, and keyboard arrows wrap with
Home/End support. Leaving the block restores the selected movement. Opening a previewed trade
pins its movement before the drawer appears, retaining the focus-return target. Contributor
rows preserve their keys while reordering and exiting rows leave the accessibility tree.

The public Arc page and MCP documentation were inspected, including the period/unit controls,
bar radio group, contributor list and accessible table. Closing the public promotional dialog
revealed the preview in the in-app browser; subsequent fullscreen, screenshot and interaction
calls timed out. Motion and responsive details therefore use the public documented behavior,
with prior movement/period inspection above. No gated source was accessed and exact Pro-source
or pixel identity is not claimed.

- `pnpm --filter @dexera/web build` and `pnpm check`: passed. Arc token, copy, focus and
  motion sweeps pass. New CSS uses container queries and semantic tokens; existing static
  KPI cards and Performance are preserved.
- The first smoke attempt found the default `21847` port occupied by an existing dev process.
  It was left running; the isolated test stack used `DEXERA_API_PORT=23846` and
  `DEXERA_WEB_PORT=23847` instead.
- Initial browser run: all 14 existing Portfolio cases passed; four new cases failed on
  measurement assertions. SVG height attributes include units, so sampling now measures
  rendered geometry. An exact percentage selector also matched the axis; bar labels now keep
  two decimals, distinguishing small fee contributions. Artifacts:
  `.artifacts/e2e-2026-10-11T06-46-00.897Z-63439/`.
- The next four waterfall cases passed, followed by the full targeted suite with an added
  preview-to-drawer focus regression: all 18 passed. The command was
  `DEXERA_API_PORT=23846 DEXERA_WEB_PORT=23847 pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-scroll.spec.ts tests/e2e/portfolio-waterfall.spec.ts --workers=2`.
- Tests exercise regular animation and reduced motion, mouse and touch selection, live
  announcements, USD/equity units, repeated period changes, empty and negative bridges,
  320–1440px containment and the existing bottom-of-page scrolling regression. Desktop and
  phone captures cover both themes; no error or failed request was recorded.
  Final artifacts: `.artifacts/e2e-2026-10-11T06-51-36.056Z-64661/`.
- Restarted the owned preview on `127.0.0.1:22847` with its existing D1 directory. Health,
  existing-account password sign-in and authenticated Portfolio return 200; the Portfolio
  heading is present without an auth redirect. Final formatting, docs and diff checks pass.

### PR 139 CI animation sampling repair

GitHub Actions [run 38123364973](https://github.com/dexera-hq/dexera/actions/runs/38123364973)
failed only the desktop waterfall animation assertion: all 50 measurements had the same
height. Its retained trace shows roughly one second between dispatching the period click and
resolving the bar for measurement. Sampling after the awaited click could miss the transition.

The test now arms a one-shot capture listener before the real Playwright click and records
the same 50 animation frames in the browser. The varied-height and reduced-motion assertions
are unchanged; the recording handles are disposed afterward. No application behavior changes.
`pnpm typecheck` and `pnpm exec biome check tests/e2e/portfolio-waterfall.spec.ts` pass.
`CI=true DEXERA_API_PORT=23846 DEXERA_WEB_PORT=23847 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts --workers=2`
passes all four desktop/phone cases without retries. Artifacts:
`.artifacts/e2e-2026-10-11T08-21-44.498Z-95842/`.
