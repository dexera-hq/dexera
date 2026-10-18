# Portfolio daily workflow

Owner: Dexera maintainers | Reviewed: 2026-10-18

## Objective and scope

Make repeated portfolio checks faster while preserving the existing Arc components, charts,
financial meaning and Rust snapshots. This is a frontend layout and navigation change.
No new financial metrics, backend behavior, execution authority or provider integration.

Sources: [Portfolio conventions](../../product/portfolio-demo.md),
[frontend guide](../../engineering/frontend.md), [UI sources](../../../apps/web/UI-SOURCES.md).

## Audit and decisions

The desktop audit found that the tall closed-trade statistics column stretches Performance
with unused space; current exposure and positions follow all historical charts. The period
control disappears when scrolling to positions or history. Captures and notes are in
`.artifacts/portfolio-ux/`.

- Job: check portfolio performance and current holdings quickly, then investigate results.
- Primary interaction: select a shared analysis period without returning to the page top.
- Regions: persistent navigation/Arc segmented period control, existing Performance, current
  positions/exposure, compact closed-trade statistics and detailed analysis, trade history.
- Keep all sections mounted. Section links preserve chart selection and table state.
- Show the actual snapshot range while a new range loads; keep reconnect/retry visible.
- Preserve pair-to-long/short exposure, the donut and all three outcome categories.

## Acceptance

- The period and section links remain reachable from the bottom of the page.
- Current holdings precede detailed historical analysis; their date scope is explicit.
- All charts, filters, sorting and trade drawers still work; asset drill-down reveals and
  focuses history beneath the toolbar.
- Desktop inner scrolling and mobile document scrolling work without hidden headings or
  horizontal page overflow at 390, 768, 1024 and 1440px.
- Updating, empty, unavailable and reconnect states remain truthful and actionable.
- Relevant static, unit, build and browser checks pass; screenshots reviewed in both themes.

## Progress and evidence

- [x] Read product/frontend/architecture guidance and Arc rules; inspect clean checkout.
- [x] Capture current desktop overview and positions/history using the in-app browser.
- [x] Implement hierarchy, persistent controls and compact statistics.
- [x] Verify affected interactions and failure states; update documentation.

## Validation and limitations

`pnpm check` and `pnpm build` pass. Logs are in `.artifacts/portfolio-ux/check-final.log`
and `.artifacts/portfolio-ux/build-final.log`. Manual dark/light review covers 390, 768,
1024 and 1440px; accepted before/after screenshots and workflow notes are in
`.artifacts/portfolio-ux/audit.md`.

The initial Portfolio run found a native-anchor failure with short/empty history: the
dashboard's outer `overflow: hidden` wrapper could scroll as well as its inner viewport,
moving the sticky toolbar out of view. Using `overflow: clip` on that outer desktop wrapper
leaves the inner viewport as the sole scroll container. The mobile document-scroll override
remains in effect. A second run includes Terminal regression coverage: 98 cases pass,
one existing mouse-only mobile case is skipped, and one asset keyboard-to-touch case fails.
Instrumentation showed that the tap selected the requested date, then native focus moved to
the new Analysis anchor. The asset slider's blur handler incorrectly cleared that selection.
It now preserves inspection when focus moves to an ancestor, while still clearing it when
focus leaves for another control. The original case then passes on desktop and mobile (2/2),
and the complete asset/workflow suites pass (18/18). No assertions or timeouts were weakened.

Commands actually run:

- `pnpm check` — passes again with the final touch fix.
- `pnpm build` — passes; `pnpm --filter @dexera/web build` and web typecheck pass again
  after the touch fix.
- `DEXERA_WEB_PORT=35067 DEXERA_API_PORT=35066 DEXERA_ARTIFACT_DIR=.artifacts/portfolio-ux-final pnpm smoke tests/e2e/portfolio-workflow.spec.ts tests/e2e/portfolio-scroll.spec.ts tests/e2e/portfolio.spec.ts tests/e2e/portfolio-live.spec.ts tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-waterfall.spec.ts tests/e2e/portfolio-exposure.spec.ts tests/e2e/terminal.spec.ts --workers=2`
  — 98 passed, one skipped, the touch failure described above.
- `DEXERA_WEB_PORT=35067 DEXERA_API_PORT=35066 DEXERA_ARTIFACT_DIR=.artifacts/portfolio-touch-regression pnpm smoke tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-workflow.spec.ts --workers=2`
  — 18 passed after the fix. Separate desktop/mobile checks also confirm that keyboard
  navigation away to Dim flat trends or Search trades clears chart inspection.

The three new workflow scenarios cover persistent period changes from history, unchanged
current holdings, native anchors and keyboard focus below the toolbar, short/empty history,
pending/error/retry truthfulness, and asset-to-history filtering and focus. Existing live
snapshot, reconnect, chart, drawer, responsive and Terminal scenarios retain their checks.
A read-only code review found no remaining actionable issue after the scroll/focus fixes.

Local demo data only; remote CI, merge, deployment and physical-device testing are outside
this task. These checks do not establish a measured reduction in a trader's task time.
