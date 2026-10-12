# Portfolio chart presentation

Owner: Dexera maintainers | Reviewed: 2026-10-13

## Objective

Refine Performance, Equity change and Realized P&L by asset using the existing Arc components
and fictional portfolio. No backend, wallet or accounting authority changes.

## Decisions and acceptance

- Performance and asset axes appear on the left. Performance has compact value tabs, a
  duration subtitle and a three-line daily tooltip matching the supplied reference.
- Equity uses its selected-window return. Realized, unrealized and asset changes compare
  complete adjacent windows using `(current - previous) / abs(previous)`; zero or absent
  references are unavailable. Drawdown compares ending values in percentage points.
- The waterfall fills its available desktop height, keeps a compact stacked layout, uses a
  tight labeled domain and gray starting/ending equity with matching detail colors.
- Asset membership is the eight most frequently closed assets in the current window, with
  alphabetical ties and no untraded placeholders. Display sorting remains independent.
- Flat checks the entire window. Portfolio reference curves are smooth; realized asset
  curves retain closing-date steps. A synchronized cursor reads `1 of N` through `N of N`.
- Pointer, touch, keyboard, reduced motion, light/dark themes and 320–1440px layouts remain
  usable. Comparison, source failure/retry and contributor details retain their behavior.

## Work and evidence

- [x] Inspect current components, calculations, documentation and Arc Line chart API.
- [x] Confirm calculation and ranking conventions with the owner.
- [x] Implement projections and chart/component extensions.
- [x] Update meaningful arithmetic and browser coverage.
- [x] Run `pnpm check`, `pnpm build` and the four Portfolio browser suites.
- [x] Inspect screenshots, update UI sources/product/quality documentation and record evidence.

Validation completed on 2026-10-13:

- `pnpm run setup`: locked dependencies, worker-build and Chromium ready.
- `pnpm typecheck`: passed.
- `pnpm test:web`: 109 tests passed, including signed comparison baselines, missing/zero
  references, window boundaries, top-eight membership and tight/flat waterfall domains.
- `pnpm check`: passed again after the final presentation/documentation fixes. Final log:
  `.artifacts/portfolio-check-final.log`.
- `pnpm build`: passed, including Rust, the API Worker and Next. Final log:
  `.artifacts/portfolio-build-final.log`.
- `DEXERA_WEB_PORT=39343 DEXERA_API_PORT=39344 pnpm smoke tests/e2e/portfolio.spec.ts
tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-waterfall.spec.ts
tests/e2e/portfolio-scroll.spec.ts --workers=2`: 47 passed, one intentionally skipped
  mouse-only case on the mobile project. The equivalent desktop case passed.
- Browser artifacts: `.artifacts/e2e-2026-10-12T16-13-47.967Z-22417`; final runner log:
  `.artifacts/portfolio-smoke-verified.log`. Reviewed captures are in
  `.artifacts/portfolio-review/`.

The first browser attempt found the checkout's usual port occupied, so validation used the
explicit unused ports above without stopping the existing server. The first actual browser
run found a legacy endpoint color overriding gray, plus invalid synthetic records and outdated
fixed-height/empty-state assertions. Those causes were corrected. Visual inspection then found
the page's generic paragraph style overriding the tooltip hierarchy; feature-scoped selectors
and explicit desktop/mobile font checks now cover it. The final full browser run passes.

Arc review covers semantic colors/type, scoped components, stable layout, complete states,
keyboard/touch operation, reduced motion, and 320–1440px containment in light/dark themes.
The shared free Line chart, Segmented control, Checkbox, Switch, Animated counter, Empty state,
Button and existing waterfall are reused; no dependency or licensed block source was added.

### Visual refinement after owner review

The same-day follow-up reduces the daily tooltip to 14/18/14px with 8px vertical and 12px
horizontal padding. Performance's main amounts stay neutral; change indicators retain their
gain/loss colors. Asset sort, scale and dim controls align with the title on wide screens and
wrap beneath it on phones. Non-flat changes now include `vs previous X days` for the displayed
window, including when the previous reference is unavailable. Flat keeps its plain mark and label.

`pnpm check` and `pnpm --filter @dexera/web build` pass. The focused command
`DEXERA_WEB_PORT=39343 DEXERA_API_PORT=39344 pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-assets.spec.ts --workers=2`
passes all 24 cases. Logs are `.artifacts/portfolio-refinement-{check,build,smoke}.log`;
the browser report is `.artifacts/e2e-2026-10-12T16-30-22.599Z-25437`.
Reviewed captures in `.artifacts/portfolio-refinement-review/` confirm the compact tooltip,
neutral amounts, aligned header and comparison labels in desktop/mobile and light/dark layouts.
Existing checks cover containment from 320 to 1440px, keyboard/touch operation, reduced motion,
empty data and source failure/retry. Arc review found no new token, copy or interaction gaps.

### Equity change readability

The two ratio explanations use the existing Arc Tooltip with an opt-in chart appearance:
the same raised surface, border, floating shadow, corners and 8px/12px padding as Performance.
Hover, focus, Escape and click/tap toggling retain their existing behavior. The waterfall uses
solid horizontal guides with Performance's border contrast. A ResizeObserver measures the SVG
axis labels, reserving enough space for percentage values and font changes without clipping.

`pnpm check` and `pnpm --filter @dexera/web build` pass. The focused command
`DEXERA_WEB_PORT=39343 DEXERA_API_PORT=39344 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts tests/e2e/portfolio.spec.ts --workers=2`
passes 33 cases, with the mouse-only hover case intentionally skipped on mobile. The existing
tooltip case compares computed surfaces in both themes; responsive checks verify that USD and
percentage labels remain within the SVG from 320 to 1440px. Zero and negative bridges, source
failures, contribution selection and Performance interactions also pass.

Logs: `.artifacts/equity-readability-{check,build,smoke}.log`. Browser report:
`.artifacts/e2e-2026-10-12T17-01-29.347Z-27916`. Reviewed desktop/mobile captures in
`.artifacts/equity-readability-review/` confirm both tooltip themes, percent-axis containment and
the visible horizontal grid. Arc review remains scoped to these chart surfaces.

## References

- [Portfolio conventions](../../product/portfolio-demo.md)
- [Frontend guide](../../engineering/frontend.md)
- [UI sources](../../../apps/web/UI-SOURCES.md)

## Remaining limitations

This screen still uses public fictional records. Local checks do not establish remote CI,
deployment or live portfolio correctness.
