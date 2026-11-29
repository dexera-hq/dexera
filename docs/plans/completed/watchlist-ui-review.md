# Watchlist UI review

Owner: Dexera maintainers | Reviewed: 2026-11-29

## Objective and scope

Address the watchlist review feedback about misaligned buttons, unnecessary description
and inconsistent presentation. Keep the existing account persistence and price behavior.
This is a frontend presentation change with no API or trading authority changes.

## Acceptance criteria

- The list selector, add-market action and management menu share one aligned toolbar.
- The selected list name appears once. List management lives in the menu; creation,
  rename and confirmed deletion remain keyboard accessible and return focus.
- Remove instructional and refresh-interval copy. Preserve simulated-data identification,
  delayed/unavailable prices, limits and recoverable save/price errors.
- Desktop and phone journeys still persist lists and open the selected chart.
- Long names fit at 320, 390, 768, 1024 and 1440px in dark/neutral and light/blue themes.

## Approach

Reuse installed Arc Select, Button, Dropdown menu, Dialog and Sortable data table. Keep
semantic tokens and free Hugeicons. Give Select an optional visually hidden label, keeping
its visible-label default. Replace duplicate headings and inline rename with a menu and
name dialog; show concise source/count metadata after the market table.

## Evidence and progress

- Inspected the current checkout, original desktop capture, frontend guide, Arc skill,
  responsive/review guidance and installed Next CSS/client-component documentation.
- Implemented the compact toolbar using existing Arc controls. Removed the duplicate name,
  instructional empty-state text and refresh-interval copy. Kept count/source metadata and
  actionable limit, save and quote errors. Name dialogs keep validation and focus return.
- Reused the table's empty state so adding the first market keeps the same surface.
- Select retains an accessible hidden label. Select/Dropdown choices use 44px targets with
  coarse pointers, while desktop menu density remains unchanged.
- `pnpm check`: initial run failed the existing client timeout test (10ms abort, observed
  after 30ms); the next full run passed without changing that test or timeout. Initial log:
  `.artifacts/watchlist-ui-check.log`; passing log: `.artifacts/watchlist-ui-check-retry.log`.
- `pnpm build`: passed. Log: `.artifacts/watchlist-ui-build.log`.
- First combined browser run: 19 passed and 3 failed. All 16 Terminal cases passed.
  The new selection assertion encountered Arc's separate visible/assistive text copies;
  it now checks the displayed selection without assuming a single DOM copy. The keyboard
  rename check exposed incorrect initial focus. The name dialog now explicitly focuses
  its input through `onOpenAutoFocus`, without a timer or changes to the focus trap.
- A second Watchlists run passed layout/keyboard and conflict/price recovery checks, but
  the two main journeys encountered the same duplicate-text issue in Arc's animated error.
  Validation assertions now check the input's actual invalid state and accessible error
  description. Application validation was not changed to make the assertion pass.
- Rebuilt the web application after the focus and metadata layout refinements:
  `pnpm --filter @dexera/web build`, passed. Log: `.artifacts/watchlist-ui-build-final.log`.
- Final Watchlists run: `pnpm exec playwright test tests/e2e/watchlists.spec.ts --workers=2`,
  6 passed. Covers create/rename/delete, duplicate-name error association, reload persistence,
  row/chart navigation, conflicts and price recovery on desktop/phone, D1 revisions,
  session/origin protection, toolbar bounds/alignment and keyboard focus return.
  Log: `.artifacts/watchlist-ui-browser-verified.log`; traces/captures/diagnostics:
  `.artifacts/watchlist-ui-browser-verified/`.
- The earlier combined run's 16 Terminal regressions passed. The final rebuild changed
  name-dialog focus and watchlist metadata placement; the six Watchlists cases above
  verified those refinements.
- Ten screenshots cover all five widths in both themes. Reviewed desktop dark, phone light
  and the narrowest 320px dark layout. Extracted captures:
  `.artifacts/watchlist-ui-review/watchlist-*.png`.
- Final `pnpm format:check`, `pnpm check:architecture`, `pnpm check:docs` and
  `pnpm typecheck` passed after the final code/test refinements. Log:
  `.artifacts/watchlist-ui-static-final.log`. Restored generated `next-env.d.ts` to its
  tracked dev-path convention after type generation; no generated-path diff is included.
- Arc automated sweeps found no new raw colors, heavy weights, decorative gradients,
  manual focus rings, uppercase transforms or em dashes in the feature changes.

### Favorites star follow-up (2026-11-29)

At the owner's request, the existing free Hugeicons star fills with `currentColor` when the
Favorites button is pressed. Unselected markets retain the outline. This CSS-only change
uses the persisted state already exposed through `aria-pressed`, preserving Arc's Button,
semantic accent, accessible name, focus behavior and touch geometry.

- `pnpm exec biome check apps/web/src/features/terminal/watchlists.module.css`,
  `pnpm exec prettier --check apps/web/UI-SOURCES.md` and `pnpm typecheck` passed.
- `node .artifacts/watchlist-star/check.mjs` passed against the running local app: outline,
  filled state, persistence after reload, removal, desktop dark and phone light/blue.
  Rejected add/remove requests retain the previous saved visual state. No browser errors.
- Reviewed the actual filled and outline button captures. Artifacts:
  `.artifacts/watchlist-star/`; type-check log: `.artifacts/watchlist-star-typecheck.log`.
- Arc review: the existing free icon and Button are reused; the CSS uses the inherited
  semantic color with no new motion, layout, copy, focus styling or dependency.
- The development server stays running for the owner's preview.

### Refinement against the app's standards (2026-11-29)

Reviewed live after merging `main`, in every state, then changed. Each line names what it fell
short of; where this differs from the sections above and below, this is the current design.

- A bordered table for rows that open charts: Alerts' rows. Its headings came loose on phones.
- 44px controls beside 36px ones: the tool tabs' small controls, 44px on touch.
- The list selector as a form select: the room and market selectors.
- Renaming one field in a dialog: `inline-edit`, as Settings does.
- "Keep list", untitled actions and menu items without icons: Alerts' confirmation and menu.
- Arc's old skeleton and "Loading" in every row: `components/loading`.
- A save error shown twice, pushing the chart down: once, in the panel or a toast.
- Prices blanked by each edit, rows that changed height: refreshes keep content.
- "5 markets", "Hyperliquid", repeated "Unavailable": removed. The status line speaks when needed.
- No motion on rows, lists, notices or the star: shared rows, `SettingsFold`, `Roll` and `Swap`.
- The star over the panel at 901px, with a native tooltip: bounded column, Arc's tooltip.
- Focus lost after removing a row: it moves to the next.

The first browser run on the production build failed five tests. Two were bugs that development
hid or missed: shared row styles loading after the panel's (touch targets of 32px), and focus
sent to a row that was leaving or lost on Escape. Two were class names in a test. All are fixed,
and the next run passed 28 of 28.

The first full `pnpm verify` failed one of 145 browser tests, the portfolio's retry test in
`portfolio.spec.ts`. It races the skeleton's swap: "Portfolio unavailable" is briefly on screen
twice. Plain `main` (8cecb55) fails it with the same error, once in 24 runs, so it is not from
this change and is left as it is. After merging that `main`, `pnpm verify` passed.

## Arc review

- [x] Reused installed Select, Button, Dropdown menu, Tooltip, Dialog, Input, Alert,
      Skeleton, Scroll area and Sortable data table; no dependency or Pro reconstruction.
- [x] Sentence-case copy, semantic tokens, regular/medium type, tabular market numbers,
      real brand logos and meaningful signed gain/loss colors.
- [x] One toolbar, shared edges/heights, no duplicate heading or ornamental descriptions.
      Source/count metadata follows the table rather than leaving a large gap.
- [x] Real persisted data, empty table, loading, conflict and price-retry states. Local
      deterministic prices remain explicitly labelled Simulated prices.
- [x] Long values truncate with the complete name available in the selector. Buttons have
      accessible names, native keyboard behavior and Arc's existing shared focus styling.
- [x] Retained library motion/reduced-motion behavior and server-safe initial state.
- [x] Checked 320/390/768/1024/1440px, dark/neutral and light/blue. Browser assertions
      measure the toolbar's shared top edge, equal heights and visible remove control.
- [x] Touch controls and menu choices use at least 44px targets; overlays retain focus
      trapping, explicit initial field focus, Escape dismissal and trigger focus return.

## References

- [Original watchlist plan](../completed/watchlists.md)
- [Frontend guide](../../engineering/frontend.md)
- [UI sources](../../../apps/web/UI-SOURCES.md)

## Remaining limits

Visual/browser checks use deterministic local simulated prices, explicitly labelled in the UI.
This presentation change does not alter the market adapter, API contracts or persistence rules.
No remote deployment or full screen-reader audit was performed. The preview stack stops after
browser verification.
