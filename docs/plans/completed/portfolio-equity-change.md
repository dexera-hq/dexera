# Portfolio equity change

Owner: Dexera maintainers | Reviewed: 2026-10-12

Replace the realized P&L breakdown with an opening-to-closing equity bridge. Scope is the
public fictional portfolio projection and its presentation; no backend, wallet or funding integration.
Reference: [Arc MRR waterfall](https://uiarc.dev/components/blocks/mrr-waterfall).
The current MCP connection has no Pro access. Reuse the existing feature-owned chart and
installed free Arc counters and segmented control without reconstructing licensed source.

## Acceptance and steps

- Reconcile opening equity + gross closed P&L + change in latent P&L - fees paid within the
  period = closing equity, including trades crossing either boundary.
- Show five connected bars, opening/closing breakdowns and contributing trades. Retain mouse
  preview, pinned selection, keyboard navigation, touch, reduced motion and accessible values.
- Verify unit conversion, zero/loss cases, period changes and contributor drawer focus.
- Check desktop/mobile layouts and both themes, then record checks and artifacts here.

## Evidence

Completed the feature-owned bridge in `equity-change.tsx` and `equity-movements.ts`.
Removed the unused closed-only bridge projection. Opening/closing rows show cash and open
P&L; gross realized, latent changes and payment-date fees reconcile exactly. The 30-day
fixture bridge is $26,813.38 + $2,624.40 + $1,203.00 - $138.85 = $30,501.93.

Reused installed free Arc animated-counter, segmented-control and motion tokens. Preview
highlight glides; click/tap pins selection; contributor drawers retain return focus. Endpoints
remain neutral, gains/losses use semantic green/red and fees amber. The cropped axis is labeled;
on the narrowest charts its range is in the caption to preserve touch target width. Short
captions and selective amount labels avoid collisions. Summary values align across wrapped labels.

Validation performed:

- `pnpm check`: passed, including 69 web tests, contracts, architecture, documentation, Rust
  checks and tests. The first standalone typecheck caught an extra formatting argument; fixed
  before the successful check and builds.
- `pnpm --filter @dexera/web build`: passed after the final UI changes.
- `DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio.spec.ts tests/e2e/portfolio-waterfall.spec.ts --workers=2`:
  16 passed in 24.0s. Artifact directory: `.artifacts/e2e-2026-10-11T18-12-08.110Z-33145/`.
- Initial browser runs exposed obsolete P&L-breakdown selectors and an incorrect compact-value
  rounding expectation in tests; updated them for the new five-bar semantics. A new negative
  opening-equity scenario confirmed the existing source validator rejects nonpositive paths
  because liquidation rules are outside the demo; the test now verifies that failure state.
- `pnpm exec biome check` on changed implementation/tests and `git diff --check`: passed.
- Checked 320, 390, 768, 1024 and 1440px viewport containment; dark/neutral and light/blue
  captures, mouse preview, touch, keyboard, both unit formats, period morphing, reduced motion,
  empty contributions, losses, source errors and boundary-crossing accounting.

The demo still has no transfer/funding records and adds none. Authoritative accounting remains
Rust-owned. No deployment or remote CI result is claimed.

Final screenshot capture rerun: four waterfall browser scenarios passed in 12.2s;
artifacts: `.artifacts/e2e-2026-10-11T18-13-11.869Z-33633/`. Captures mount with reduced motion to avoid photographing
a running counter or contributor transition halfway through.

## Follow-up: split realized results and match hover transparency

Owner request on 2026-10-12: split realized gains/losses and correct the hover transparency.
The six-bar bridge keeps positive/negative gross closed results separate, leaving payment-date
fees in their own movement. Gross zero contributes to neither bucket. A small gross winner
made net-negative by fees remains in gains, verified by a dedicated accounting case.

Public Arc preview inspected through Playwright after the in-app browser timed out. Rendered
bar opacity is 1 at rest and 0.28 for non-hovered bars during mouse preview. The local chart now
uses these states, a hover-only moving background, and 0.42 opacity for inactive amount labels.
Pinned selection stays independent; leaving the chart clears visual dimming while the contributor
preview remains reachable in its panel. Touch selects without persistent hover transparency.
Four summaries use a two-by-two layout on small screens.

Validation for this follow-up:

- `pnpm test:web`: 70 tests passed, including reconciliation and the fee-induced net loss case.
- `pnpm typecheck`, `pnpm --filter @dexera/web build`, scoped Biome, docs check and
  `git diff --check`: passed.
- The two portfolio browser suites passed 15/16 initially; one test accidentally renamed the
  unrelated asset heading when updating movement selectors. Fixed that selector; the failed
  desktop scenario then passed on its own (10.0s; 14.2s including setup). All 16 scenarios
  have passed on this implementation. Initial artifacts:
  `.artifacts/e2e-2026-10-11T18-28-29.670Z-38361/`; final desktop hover evidence: `.artifacts/e2e-2026-10-11T18-29-17.648Z-38819/`.
- Browser assertions verify six bars, the gain/loss amounts and colors, rest opacity 1,
  non-hovered opacity 0.28, restoration on pointer exit, independent pinned selection and
  touch selection without hover dimming, plus prior responsive/keyboard/period coverage.
- Public-preview observations are stored in `.artifacts/arc-hover-reference/`. No Pro source
  was accessed. Current 30-day bridge: $26,813.38 + $3,694.00 - $1,069.60 + $1,203.00
  - $138.85 = $30,501.93.

## Follow-up: selection marker and contribution detail layout

On 2026-10-12, compared the public Arc preview and the owner's screenshot with the local
block. The selection marker now spans exactly the bar width, sits above its caption, and
slides with the existing smooth motion token. It follows pinned selection independently of
the mouse preview. Removed the visible axis/instruction caption while retaining an accessible
axis range. The date range includes the year and a semantic direction arrow accompanies the
rolling change amount and percentage.

The right panel now has an inline marker/title/amount header, an animated contributor count,
and rows with a rolling amount, secondary detail and a thin proportional track. More than six
entries are presented as five leaders plus an Other trades total. Expanding preserves all
trade inspection actions and focuses the first revealed row; hovering a previously expanded
movement does not steal focus. Widths use absolute magnitudes so mixed-sign unrealized changes
remain bounded and all tracks together represent 100%. Signed amounts still reconcile exactly.
The compact list shows all six rows; only expanded lists scroll.

Validation:

- `pnpm typecheck`, `pnpm --filter @dexera/web build`, scoped Biome, `pnpm check:docs`,
  Prettier and `git diff --check` passed.
- `DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts --workers=2`:
  six cases passed, covering desktop/mobile, selection geometry and animation, contribution
  shares/expansion, drawer focus, period/unit changes, responsive widths, empty/negative data
  and invalid-source handling. An initial run passed the four existing cases but hit an
  incorrectly nested locator in the two new cases; corrected before the passing full run.
- After guarding explicit expansion focus, reran the two affected cases with
  `--grep='detail styling' --workers=2`; both passed, including the new no-focus-stealing assertion.
- Reviewed desktop dark/light, the loss-hover panel and mobile captures in
  `.artifacts/e2e-2026-10-11T19-13-13.788Z-44670/`. The first capture exposed a clipped remainder
  row inherited from the old fixed-height list; removed that cap for the compact view.
- Reused free Arc counters/segmented control, Hugeicons and Motion; no Pro source or new
  dependency, backend change or deployment. Public reference artifacts are in
  `.artifacts/equity-detail-reference/`.

## Follow-up: prevent hover layout growth

Rapid hover reproduced a 960px panel-height increase: `ContributorRow` did not pass the
AnimatePresence measurement ref to its `motion.li`, so exiting rows stayed in normal flow.
Forwarded the ref using React 19's ref prop. Reserved a 480px six-row list viewport so normal
differences in contribution counts also leave the chart position unchanged. Overflow stays
inside the list, including expanded entries.

The regression fails before the fix and passes afterward at 1440px and 390px, sampling panel
height, chart position and chart height during rapid previews. A further assertion confirms
every exiting row is absolutely positioned rather than occupying flow.

- `pnpm --filter @dexera/web build`, `pnpm typecheck`, scoped Biome, docs check and
  `git diff --check` passed.
- `DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts --workers=2`:
  seven passed; the mouse-only regression intentionally skips the phone project, whose touch
  cases pass. Artifacts: `.artifacts/e2e-2026-10-11T19-18-04.726Z-48461/`.
- Final regression rerun with `--grep='hover keeps' --project=desktop-chromium --workers=1`
  passed with the additional exit-position assertion. Artifacts:
  `.artifacts/e2e-2026-10-11T19-18-44.361Z-48866/`.

## Follow-up: consistent units and movement order

The `% of start` switch now changes the movement summaries and right-hand detail amounts
alongside the chart. A shared amount counter formats dollars or percentages using opening
equity as the denominator, including endpoint components and the grouped remainder. Counts
remain counts; proportional tracks still represent absolute contribution shares. The account
headline retains its dollar value and dollar/percentage change. Nonpositive opening equity
continues to fall back to USD.

The fixed movement order is now start, realized gains, unrealized change, realized losses,
fees, end. Unrealized change retains its actual sign and color; it is not assumed positive
and does not reorder dynamically when switching periods. Bridge levels are recomputed in
this order, with every contribution and the closing snapshot still reconciling.

Validation: `pnpm test:web` passed all 70 tests, including reordered bridge reconciliation
across periods and negative latent changes. `pnpm typecheck`, the web production build,
scoped Biome checks, documentation checks and `git diff --check` passed.
`DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts --workers=2`
passed seven cases; the mouse-only case intentionally skips the phone project. Browser
coverage checks positive/negative/zero percentages, individual and grouped contributions,
100% starting equity, ending equity, switching back to dollars, the new keyboard order and
the existing hover stability regression.

## Contextual insights and red fees (2026-10-12)

Replaced the four repeated movement totals above the waterfall with two contextual ratios:
paid period fees / gross realized gains, and unrealized change / positive net equity growth.
The unit selector only changes waterfall and contributor amounts; these ratios retain their
own denominators. No gross gains produces an unavailable fee ratio. Flat or declining equity
produces an unavailable latent share, with an explicit reason. Valid negative or above-100%
shares are preserved. Fees include payments for open positions, so the fee ratio is not a
closed-trade commission rate.

Fees now use the loss token consistently in the bar, marker, contribution tracks, detail
amounts and portaled trade drawer. Zero fees stay neutral. Other contributor amounts retain
the reference's neutral treatment.

Validation:

- Five equity unit tests passed, including zero/negative denominators, zero fees and ratios
  below zero or above 100%. The first new test exposed negative zero for a zero fee ratio;
  normalizing the nonnegative paid-fee magnitude resolved it.
- Typecheck, production web build, scoped Biome and documentation checks passed.
- `DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts tests/e2e/portfolio.spec.ts --workers=2`:
  19 passed; the mouse-only hover test skips mobile. Coverage includes both units, ratio values,
  fee/loss color consistency, unavailable explanations, period changes, responsive layout,
  details, keyboard selection and the existing hover-height regression.
- Directly reviewed dark desktop and light mobile captures in `.artifacts/equity-insights/`.

## Restore selection on chart exit (2026-10-12)

Removed the available-ratio captions "Paid fees / gross realized gains" and "Share of net
equity growth"; unavailable-ratio explanations remain. Leaving the chart now clears both
the local hover emphasis and the parent detail preview, so entering the right-hand contributor
panel immediately restores the clicked selection. Previously only leaving the whole block
cleared the detail preview.

Validation: typecheck, web production build, scoped Biome, documentation links, Markdown
formatting and diff whitespace checks passed.
`DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts --workers=2`
passed 7 tests with the mouse-only height regression skipped on mobile. The updated regression
moves from a hovered bar into the right-hand panel and above the chart, checks restoration of
the pinned movement and full opacity, and retains click/touch, drawer focus, unavailable
ratios and hover-height coverage.

## Explain insight calculations on demand (2026-10-12)

The two ratio labels now compose installed Arc Tooltip and Popover components. Hover or
keyboard focus reveals the formula and unavailable case; click, Enter or touch opens the
same explanation with Escape dismissal and focus return. A small Hugeicons information
icon signals the help. Available ratios retain no captions beneath their values. Fee copy
includes open-position fees; unrealized copy explains the positive-growth denominator and
possible negative or above-100% contributions.

Validation: typecheck, production web build, scoped Biome, documentation links and diff
whitespace checks passed. The waterfall browser suite passed 9 tests with 1 mouse-only test
skipped on mobile. New coverage checks hover, keyboard focus, Enter/tap, dismissal, focus
return, viewport containment and absent inline formula text. Dark desktop and light mobile
help surfaces were also reviewed locally. No backend or calculation changes were made.

## Restore Arc tooltip appearance and readable labels (2026-10-12)

Compared the installed tooltip with `https://uiarc.dev/r/tooltip.json`: Dexera had replaced
Arc's inverted 14px surface with a compact 12px toolbar bubble. Added an opt-in `arc`
appearance using the registry's original colors, spacing, radius and font weight, preserving
existing toolbar defaults. Equity's explanations now use that surface for hover, keyboard
focus and click/tap, with no separate Popover. Optional press toggling preserves the same
Radix tooltip semantics and Arc motion.

The period, ending-equity label, ratio labels and change date now use `--text-sm` (14px).
Ratios keep `--text-lg` (18px) on phones rather than shrinking to 14px. Compact chart labels
and contributor metadata retain their existing hierarchy.

Validation: typecheck, production web build, scoped Biome, documentation links, Markdown
formatting and diff whitespace checks passed. The initial browser run found a repeated-touch
race: Radix outside-dismiss closed the bubble before the trigger toggled it, reopening it.
Ignoring outside-dismiss only when pressing its own opt-in trigger fixed the cause.
`DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio-waterfall.spec.ts --workers=2`
then passed 9 tests with 1 mouse-only test skipped on mobile. Coverage includes repeated taps,
Escape/outside dismissal, keyboard toggling, 14px tooltip text, absent inline captions and
responsive chart behavior. Dark desktop and light mobile screenshots from that production
suite were visually reviewed. The pre-existing interactive CLI session stalled during
capture, so the suite supplied the final visual evidence instead.

## Formula-only tooltips (2026-10-12)

Removed all explanatory sentences from the two tooltip bodies. Fees show paid fees divided
by gross realized gains times 100; unrealized contribution shows the change in unrealized
P&L divided by the change in equity times 100. Existing unavailable states beside the values
are unchanged. Updated the product documentation and existing browser assertions.

Validation: production web build, scoped Biome, documentation links, Markdown formatting and
whitespace checks passed. The targeted `Equity insight calculations` browser tests passed on
both desktop and mobile (2 tests), including formula content, absent extra explanations,
hover/focus/tap, dismissal and viewport containment.

## Branch publication checks (2026-10-12)

Before publishing the accumulated Portfolio changes, `pnpm typecheck`, `pnpm test:web`
(71 tests), `pnpm check:architecture`, `pnpm check:docs`, scoped Biome, Markdown formatting
and `git diff --check` passed. The production build and targeted desktop/mobile tooltip
checks were already validated for this final implementation. The optional extension of the
new tooltip appearance to other Portfolio surfaces was cancelled and fully reverted.

## Resolve PR #139 against main (2026-10-12)

Integrated `origin/main` at `82e9e49` into the Portfolio branch without rewriting its history.
Resolved the UI-source and frontend-guide overlaps by retaining both Portfolio documentation
and the incoming authentication, custom-chart and scrolling documentation. Both historical
chat test repair records remain in the chat plan. The shared smoke test now combines the
unique seeded mention and 100ms typing polling with an assertion that identifies the replying
visitor, using the incoming bounded timeouts.

Validation: the first `pnpm check` overlapped the dependency-triggered formatter and stopped
on the frontend guide's formatting. After formatting completed, the full `pnpm check`
passed, including TypeScript, JS and Rust tests, Clippy, contracts, documentation and
architecture checks. The production web build also passed.
`CI=true DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/chat-actions.spec.ts tests/e2e/portfolio.spec.ts tests/e2e/portfolio-assets.spec.ts tests/e2e/portfolio-waterfall.spec.ts tests/e2e/portfolio-scroll.spec.ts --workers=2`
passed 33 tests without retries, with the mouse-only hover case skipped on mobile. This covers
both conflicting chat tests, Portfolio loading/error states, scroll containment, chart and
waterfall interactions, tooltips, filtering and trade details on desktop and mobile.

## PR #139 CI regression repair (2026-10-12)

Run `38202546109` passed checks and builds, then failed four browser cases. Downloaded the
failed traces and screenshots. The asset scale recording started after Playwright's click
round trip, missing the animation on the slower runner. Scale and sort recordings now arm
capture listeners before clicking. The same frame-count and reduced-motion assertions remain.
The scroll and waterfall traces progressed through successful assertions until their combined
30-second budgets expired; the matrix now has independent viewport tests, and waterfall
preview, detail/units and period/responsive checks have separate tests. No global timeout,
retry count or assertion threshold was relaxed. A first local run caught the split scroll
test trying to collapse the sidebar on narrow layouts; it now widens before that control.

The mobile asset case detected a label beyond its narrow figure. Value ticks now anchor to
the right of the existing 48px gutter instead of starting 10px into it. The containment
assertion now reports offending text, classes and bounds rather than only a boolean.

Local validation: typecheck, web production build, scoped Biome, documentation links,
Markdown formatting and whitespace checks passed. The targeted asset, scrolling and waterfall
browser suite passed 27 cases with one mouse-only test skipped on mobile, without retries.
Remote CI remains the acceptance gate for this repair.

The next remote run, `38205935723`, passed all four previously failing cases (107 browser
cases passed, two skipped). One other combined Portfolio case exhausted its 30-second budget
at the final dark-theme screenshot after its interaction and layout assertions succeeded.
Split period/navigation, history/detail and responsive/theme coverage into independent tests,
retaining their assertions and the default timeout and retry settings. The focused command
`CI=true DEXERA_API_PORT=49960 DEXERA_WEB_PORT=49961 pnpm smoke tests/e2e/portfolio.spec.ts --workers=2`
passed all 16 desktop/mobile cases locally. Typecheck, scoped Biome, docs, Markdown and
whitespace checks passed; `pnpm check:bundles` also passed for the preceding application code.
The next remote run must confirm the complete pipeline.
