# Quality status

Owner: Dexera maintainers | Reviewed: 2026-12-12

This document distinguishes current evidence from future product evidence. The commands and
results for the Cloudflare, landing page and sign in work are recorded in
[its plan](../plans/completed/cloudflare-landing-auth.md).

| Area             | Current coverage                                                                                                                                                                                                                                                                                                                                                                                                         | Next evidence needed                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Reproducibility  | Runtime pins, lockfiles, frozen install, wasm target, pinned worker-build                                                                                                                                                                                                                                                                                                                                                | Required approvals (open decision)                                                                                                        |
| Architecture     | Resolved frontend/package import boundaries and negative tests                                                                                                                                                                                                                                                                                                                                                           | Domain/crate constraints as modules grow                                                                                                  |
| API              | Auth flows (sign up, codes, passwords), limits, expiry, outages and config tests; request IDs; log privacy                                                                                                                                                                                                                                                                                                               | D1 and R2 adapter tests beyond the local smoke path                                                                                       |
| Market data      | Hyperliquid adapter and ingester, mock determinism, candle invariants, paging, stream/history agreement, bounds, logo identity and SVG rebuild                                                                                                                                                                                                                                                                           | Production freshness and ingester rows                                                                                                    |
| Rate limits      | Each class and action: burst, recovery, isolation, parallel requests (memory and real D1), clock edges, true waits, an hour of heavy use; browser tests of what people see, desktop and phone                                                                                                                                                                                                                            |
| Assistant        | Session required, request limits, citations match references, signal refusal                                                                                                                                                                                                                                                                                                                                             | Real model evaluation                                                                                                                     |
| Models           | OpenRouter bodies and replies (shape, size, errors in a 200, cut answers), refusals before sending (personal data, paid fallbacks), pacing and the ledger, validation of decisions and briefs, the ingester with a scripted provider (headline only without consent, fallback order, no allowance, rewriting with consent), config and deploy checks                                                                     | A trial on real stories with a key (agreement, latency); the Worker adapter is untested against OpenRouter                                |
| Chat             | Private room isolation, join refusal and limits, paging, streams by revision, edits, deletions, replies, reactions, typing, outages, usernames and pictures, the simulation's determinism and claims                                                                                                                                                                                                                     | Load test of stream polling, moderation                                                                                                   |
| Alerts           | Crossing, direction, greater and less than, once and every time with the one minute wait, expiry, restart and edit, restarting and deleting a selection (skips, outages, stale revisions), owner isolation, the limit, one record for concurrent streams, outages, wording and control settings; mention notifications (room access, author, dedupe and cap, edits, deletion, both kinds on one stream, unread per kind) | Durable evaluation with no tab open, load test of stream polling; D1-only paths (mention batch, cascades) are checked by hand on local D1 |
| Pictures         | Type and size checks, object replaced and deleted, unserved once replaced, outages                                                                                                                                                                                                                                                                                                                                       | Sweeping orphaned R2 objects                                                                                                              |
| Account settings | Username rules, owner isolation, limits, races on the memory store, outages; browser tests for renaming, pictures, rollback, Undo and preferences                                                                                                                                                                                                                                                                        | Concurrent changes on D1; manual screen reader pass                                                                                       |
| Contracts        | Rust -> OpenAPI and settings -> TS types/constants/validators drift check                                                                                                                                                                                                                                                                                                                                                | Released API compatibility baseline                                                                                                       |
| UI               | Desktop and reduced-motion phone smoke for landing, sign up, code sign in, status, terminal, chat, alerts and Focus; redirect rules unit tested (`safeNext`, stale cookies); browser tests of signed-in redirects, expired sessions, sign in straight to the dashboard and setting and changing a password                                                                                                               | Accessibility audit and measured performance                                                                                              |
| Panes            | Browser tests of dragging, keyboard, collapse, reset, persistence, first paint, corrupt cookies, small windows, phone layout, remounting, polling, touch and chart gestures                                                                                                                                                                                                                                              | Manual screen reader pass, Safari and Firefox                                                                                             |
| Runtime          | Local Workers with D1, isolated ports, logs, process cleanup                                                                                                                                                                                                                                                                                                                                                             | Itemized production results, D1 rows and CPU time                                                                                         |
| Delivery         | Deploy script unit tests and dry-run bundles                                                                                                                                                                                                                                                                                                                                                                             | Post-deploy check of D1, R2 and Resend beyond `/api/health`                                                                               |
| Knowledge        | Indexed docs, links, ownership, review age, maintenance guide                                                                                                                                                                                                                                                                                                                                                            | Human/agent semantic review against behavior                                                                                              |
| Product          | Waitlist, accounts, terminal on Hyperliquid data, read-only wallets and their portfolio, a mock assistant                                                                                                                                                                                                                                                                                                                | Trading, a real wallet app, assistant and coded backtests                                                                                 |

Production deploys pass their health check. On 2026-11-27 production D1 stored a sign-in code
and Resend delivered it to its test address and to the owner's inbox. Argon2id's CPU
time was measured in local `workerd` and, on 2026-12-11, in one production sign in (94 ms) and one
password set (80 ms) ([ADR 0024](../decisions/0024-passwords-back-on.md)).

On 2026-11-30 the owner reported "Production works", after being asked to check email-code sign
in, a picture upload, a watchlist, live prices, the WIF, TRUMP, ARB, S and W markets, and D1 row
figures. They gave no individual results or D1 numbers, so this is a general report and not
verification of each item. D1 rows written and read and CPU time were since read from Cloudflare's
analytics on 2026-12-01 and 2026-12-09 ([stream reads](../plans/completed/stream-reads.md)), and
`market_synced` row counts one by one remain unverified. Deploy run 46335381373 for `af5de04` succeeded that day: it applied
`0005_watchlists.sql`, passed the health check and shipped #184, #185, #186, #179 and #187.

The [authentication page redesign](../plans/completed/auth-page-redesign.md) has local
production-browser coverage for both authentication methods, registration, rejected fields,
delivery failure, cooldowns, session removal and dashboard return paths (24 desktop/mobile
tests). Visual checks cover both themes at 320 to 1440px, keyboard password reveal, long
addresses and image failure. A registration race test confirms that a username claimed
during verification restores the details and focuses the field to correct. This is local
UI/authentication evidence, not an audit of accessibility or remote delivery.

The redesigned sign-in pages ([ADR 0025](../decisions/0025-session-redirects.md), 2026-12-11)
replace the passkey and single sign-on choices and the passkey preview described below, which are
kept as history. Remaining gaps: the light theme is not shipped, so the pages were seen only in
dark; no screen reader pass of the code step's countdown; iOS one-time-code autofill into the first
slot is untested on a device.

The [method chooser follow-up](../plans/completed/auth-method-chooser.md) retains those 24
passing browser cases through the new initial card. Direct browser checks confirm that the
unimplemented passkey/SSO choices cannot simulate a live sign-in. The new-account tests also
cover a failed sign-out: its error stays inside the card and the session remains until a
successful retry. WebAuthn and OAuth still require implementation and provider validation.

The [passkey sign-up preview](../plans/completed/passkey-signup-preview.md) adds isolated UI
states for username, email, code and passkey creation. Browser checks cover field/code
rejection, preserved drafts, email changes, cancellation/retry and completion without auth
requests, credentials, a session or a dashboard redirect. All five states passed 50 layout
cases across five widths and both themes, including a 254-character email; reduced-motion
keyboard completion also passed. `pnpm check`, `pnpm build` and the 12 targeted desktop/mobile
authentication regression tests passed. This is local UI evidence, not WebAuthn integration.

Intelligence's overview layout ([ADR 0027](../decisions/0027-intelligence-layout.md), 2026-12-11)
has unit tests for the reducer (moves, steps past hidden modules, sizes, hiding, adding back,
reset), serialization, repair of corrupt or partial layouts and migration through injected
versions, and browser tests for moving by keyboard and pointer, resizing by corner (free under the
pointer, snapped on release) and arrow keys, a mouse's card menu, hiding and adding back, reset, persistence across reloads, corrupt stored layouts, the
section and market in the address (reload, back and a shared link) and a phone moving and
resizing through menus. Remaining gaps:
the layout is per browser; dragging was tried in Chromium only, and with no screen reader beyond
the live region's text; the topic map does not follow the market, as the API has no topics per
market; the light theme is not shipped, so light was seen only by forcing it.

Future tests should target financial arithmetic/state transitions, owner isolation, no duplicate
orders, deterministic replay, no future-data leakage, sandboxing and failure recovery according
to [the product sources](../product/context.md). Do not add passing placeholder tests for these.

## Smoke reliability (2026-12-10)

Four smoke failures on `main` and dependency pull requests had these causes, each now fixed:
hold to confirm dropped a full hold when the page stalled before its fill finished (#231), Era's
status line changed "Answered in 7s" to "8s" after answering (#232), the assistant exchange ran
right at Playwright's 30 second default (#235), and its test had to catch a 450ms tool on screen
(#236).

The two left unexplained then, and five more flaky tests, are explained and fixed in
[the test stability plan](../plans/active/test-stability.md#decembers-flaky-tests-2026-12-10).
Three were product bugs: a turn of the wheel up a streaming conversation was pulled back down, a
reaction still being saved vanished when the room's stream brought its message, and asking for
less motion while the page was open let the next divider press spring. The rest were test races
and a test that compared clock times as text across midnight.

One gap remains from them: on a phone, settings' Wallets skeleton is 236px taller than an account
with no wallets, so everything below it jumps up as it loads (8px on desktop). The frontend guide
asks that nothing move as content arrives. A sample cannot know how many wallets an account has,
so its shape is a choice still to make.

On 2026-12-12 the Positioning test's jump to the top after picking a market was traced to the test
clicking during the section's 240ms entrance. Playwright found the row unstable, and its retry
scrolled the row to the viewport's end. Intelligence tests now wait for the section to finish
easing in ([the plan](../plans/active/test-stability.md#the-positioning-test-2026-12-12)).

## Account watchlists (2026-11-28)

The [watchlists change](../plans/completed/watchlists.md) adds bounded account-owned lists,
conditional revisions, and batch prices to the terminal. Five Rust integration cases cover
ownership, mutations, malformed/oversized documents, concurrent first writes, no-op saves,
provider/storage failures and price changes. Two client cases cover generated guards,
authenticated transport and conflict propagation.

`pnpm check` and `pnpm build` pass locally. The combined Terminal/Watchlists browser run passes
22 desktop/phone cases; all six Watchlists cases pass again after the final focus and compact
row refinements. Tests exercise the actual local Worker and D1 migration, persistence after
reload, concurrent first writes and updates (one 200 and one 409), explicit conflict reload,
price failure/recovery, session/origin protection and keyboard focus return. Ten visual/layout
cases cover 320/390/768/1024/1440px, dark/neutral and light/blue. Screenshot review led to a
two-column row that keeps its remove control visible on phones. The final layout checks
include that control's bounds, not only the document width.

These are local results against deterministic market data. Hyperliquid adapter behavior is
covered by its existing tests; live Hyperliquid watchlist traffic, remote migration/deployment,
load and assistive-technology audits were not exercised. The plan records prerequisites,
initial failures and artifact locations.

### Watchlist UI review (2026-11-29)

The [UI follow-up](../plans/completed/watchlist-ui-review.md) aligns a compact toolbar,
removes duplicate headings and instructional/refresh copy, and moves list management to
Arc's existing menu. Shared Select keeps its accessible label when visually hidden;
Select/Dropdown choices retain 44px touch targets. The name dialog explicitly focuses its
field and returns focus after dismissal. Empty lists reuse the existing table shell.

`pnpm check` and `pnpm build` passed locally; the web build passed again after the focus/layout
refinement. All 16 Terminal browser regressions passed, followed by all six updated Watchlists
cases. These include duplicate-name errors attached to the input, menu touch targets,
keyboard open/Escape/focus return and measured toolbar alignment at five widths in both
themes. Ten captures cover these layouts using local simulated prices; desktop dark,
phone light and 320px dark received visual review. The plan records
an initial known timeout-test failure, corrected browser assertions for Arc's separate
visible/assistive text copies, and the actual dialog focus defect found during verification.
No remote deployment or full assistive-technology audit is implied.

### Watchlist UI refinement (2026-11-29)

The panel now matches the other tool tabs (see the [frontend guide](frontend.md#watchlists) and
[the review](../plans/completed/watchlist-ui-review.md)). Browser tests add the star's optimistic
answer and rollback, focus after removing by keyboard, recovery inside the create dialog, stable
row heights while prices load, prices kept through an edit, the loading, fast and failed states,
and touch targets on a phone. The header's bounds are checked at 901px, where the star reached
over the panel. Delisted rows were not seen live, as Hyperliquid's catalog had none that day.
There is no reordering, so no reorder motion. No screen-reader audit was performed.

## Portfolio open exposure (2026-10-16)

The [pair sunburst](../plans/completed/portfolio-exposure.md) adds checked Rust aggregation by
instrument without changing existing totals or asset fields. Tests cover duplicate positions,
one-sided exposure, a balanced hedge, zero-rounded notionals, empty positions, total
reconciliation and independence from period/history filters. Generated contracts and the
browser projection are verified together; geometry tests cover full circles, empty sides,
tiny labels and interrupted transitions.

`pnpm contracts:generate`, `pnpm check` (184 Rust, 94 web, 30 client and 28 harness tests) and
`pnpm build` pass. The complete Portfolio browser run passes 65 tests with one existing
mouse-only mobile skip. All eight new exposure cases also pass in a focused rerun after the
final interaction/accessibility refinements. The real SSE regression keeps the selected
pair through snapshot updates and history filters. Controlled scenarios verify reconnection
with the last snapshot, pair disappearance, keyboard/touch, zero-side inspection, exact
shares, stable SVG nodes, interrupted morphs and live changes to reduced-motion preferences.
Screenshots cover both themes at 390, 768, 1024 and 1440px. Public Arc preview interaction and
visual comparison, initial failures, corrections and artifact paths are recorded in the plan.
This is local evidence over the existing simulation, not CI or deployment evidence.

PR #151's [CI follow-up](../plans/completed/portfolio-exposure.md#ci-follow-up-pr-151) reproduces
an Alerts response-ordering race: a late restart response could overwrite a newer triggered
record already delivered by SSE. The provider now preserves newer update timestamps and
trigger counts across individual/bulk responses and snapshots. Three unit tests and a
controlled real-Worker browser scenario protect the behavior. `pnpm check`, `pnpm build` and
all 15 applicable Alerts desktop/mobile cases pass locally, with one existing phone layout
skip. Subsequent remote results are tracked in
[PR #151's checks](https://github.com/dexera-hq/dexera/pull/151/checks).

The next run passes both Alerts regressions and reveals a test-only reconnect race: automatic
Portfolio recovery could remove Retry before its click. The test now enables recovery on the
explicit retry's snapshot request. Its assertions and timeout remain intact. The complete
browser stage took 15.3 minutes, leaving no room for bundles within the former 20-minute job
budget; CI now allows 30 minutes for all stages. Local Cloudflare bundle checks pass.

## Portfolio Rust migration (2026-10-14)

Accounting and simulation now have native Rust coverage, including the archived reference's
three periods, exact rounding, paid-fee boundaries, previous windows, per-asset reconciliation,
hedges, midnight and rolling-history continuity. HTTP tests exercise auth, owner isolation,
invalid queries, disabled/failed providers, five-second SSE, bounded streams, session expiry,
reconnect snapshots and shared Era evidence. Generated validators and browser projections are
checked together using Rust-produced fixtures. The existing visual cases now consume API
responses; additional cases exercise the local Worker and stream recovery.

Contract generation, `pnpm check` (183 Rust, 91 web, 30 client and 28 harness tests) and
`pnpm build` pass. The affected Portfolio/Terminal browser run passed 68 cases; all seven
initial failures passed after correcting test adaptations in an eight-case targeted rerun.
This validates all 75 applicable desktop/mobile cases, with one existing mobile mouse-hover
case skipped. The real Worker cases cover live updates, preserved interactions, stream recovery,
stale/invalid responses and session revocation. Commands and artifacts are recorded in the
[migration plan](../plans/completed/portfolio-rust.md). This validates only the local simulation:
real wallet/DEX records, funding, margin, liquidation, external deduplication and persistence
still require provider work. Production Portfolio is intentionally unavailable (503).

The contributor-ID overflow follow-up passes web type checking and the scoped Biome check.
Local browser inspection at 320, 390, 768, 1024 and 1440px confirms single-line details,
ellipsis when needed, visible Long/Short labels and no page overflow. The complete trade ID
remains in the accessible text and was verified in the trade drawer.

The first remote Portfolio CI run exposed a combined asset scenario's time-budget exhaustion
and a sign-out assertion that rejected the valid stream-driven login return path. The former
is now three independent scenarios with the same assertions and timeouts; sign-out explicitly
checks the 204 revocation and protected dashboard access. All four affected scenarios pass
twice on desktop/mobile (16 local cases). The [CI follow-up](../plans/completed/portfolio-rust.md#ci-follow-up-2026-10-14)
records the traces, commands and remote check link.

## Portfolio demonstration (2026-10-11)

The closed-trade presentation follow-up (2026-10-17) installs the free Arc donut and reuses
animated counters. Local checks: `pnpm typecheck`, `pnpm format:check`,
`pnpm check:architecture`, `pnpm check:docs`, `pnpm --filter @dexera/web build`, and
`pnpm exec tsx --test apps/web/tests/portfolio*.test.ts` (10 passing tests).
Playwright CLI review checks 390/768/1024/1440px, dark/neutral and light/blue themes,
reduced motion, keyboard inspection, a touch-enabled phone context, period changes,
large amounts, unavailable/retry, and Rust-calculated empty/wins-only/losses-only/flat-only
fixtures. Every scenario retains the three legend counts and inspection cannot filter them.
Initial review-script waits used a response listener after the click and a wrong retry label;
both were corrected and rerun. A formatting sweep initially included temporary JSON fixtures;
review artifacts were moved under ignored `.artifacts/closed-trade-stats` before the final sweep.
A subsequent correction restores Arc's native ring size and synchronized legend in select
mode, replacing the static custom legend. Repeated browser checks cover row-to-arc hover,
pin/preview restoration, keyboard navigation, all three zero-count rows, empty arc geometry,
period updates and responsive themes. Zero categories stay in the native legend without
inventing nonzero values or changing totals.
This is local UI evidence over simulated data, not remote CI, deployment or device validation.

PR #152's [failed CI run](https://github.com/dexera-hq/dexera/actions/runs/38947961281)
exposed an unintended empty-win-rate label change and a tooltip test reading the prior
render immediately after ArrowLeft. The repair restores `Not available` and waits for the
selected date before reading its value, preserving all assertions and timeouts. Replaying
the nine failing scenarios on both Chromium projects reproduced only the two empty-state
failures before repair (16 passed). The same 18 cases pass after repair with `CI=true` and
two workers. The web production build and focused Biome check also pass. Other remote
timeouts did not reproduce locally; the new remote run remains the CI acceptance boundary.

The [next CI run](https://github.com/dexera-hq/dexera/actions/runs/38951956433) passes
Portfolio but fails one mobile Terminal axis gesture. Its trace shows the gesture starting
under `Loading chart`: the readiness locator for `Live prices` also matched
`Connecting to live prices`. Terminal readiness assertions now require an exact match.
Temporarily delaying candle responses by 1.5 seconds reproduces the same missing `Auto`
failure before the fix; the delayed scenario passes on both Chromium projects after it.
The delay is diagnostic only and is removed from the committed tests.
`CI=true pnpm exec playwright test tests/e2e/terminal.spec.ts --workers=2` then passes
all 22 cases. Focused Biome/Prettier checks and `pnpm check:docs` pass. Remote CI remains
the acceptance boundary; no product behavior or test timeout changes.

The [following CI run](https://github.com/dexera-hq/dexera/actions/runs/39018190224)
passes Terminal and exposes a remaining Performance readout race. The trace shows the
active date clearing during the panel screenshot, before ArrowLeft: screenshot scrolling
can move the plot away from the pointer and fire `pointerleave`. The test now moves the
pointer outside the chart before keyboard inspection, so screenshot scrolling cannot
clear that selection. Existing date/value assertions and timeouts remain unchanged.
`CI=true pnpm exec playwright test tests/e2e/portfolio.spec.ts --grep
'Performance shows a compact daily readout' --workers=2 --repeat-each=5` passes all
10 desktop/mobile cases. Focused Biome/Prettier and documentation checks pass.

The [subsequent CI run](https://github.com/dexera-hq/dexera/actions/runs/39020588766)
passes those interactions but reaches the 30-second test budget in two combined scenarios.
Their traces show successful assertions throughout, with cumulative time spent in repeated
metric comparisons, viewport checks and data reloads. Performance metric comparisons now
run separately from its adjacent-day/responsive checks; asset ranking/responsiveness runs
separately from sparse/empty period transitions. Every existing assertion is retained,
with the same test/expectation timeouts and no retries. The four resulting cases pass
three repetitions on both Chromium projects (24 runs) using `CI=true`, `--workers=2`
and `--repeat-each=3`; focused Biome/Prettier and documentation checks pass.

The [next run](https://github.com/dexera-hq/dexera/actions/runs/39022040511) passes
those split cases and times out only in the combined Portfolio overview test. Its trace
reaches the final screenshots without a failed assertion. The metric/period controls
and the analytics-to-trades/responsive flow now run independently, retaining the
existing checks and screenshots under the unchanged timeout. Both cases pass three
repetitions on desktop and mobile (12 runs) with `CI=true`, `--workers=2` and
`--repeat-each=3`. Focused Biome/Prettier and documentation checks pass.

The [Portfolio demo](../product/portfolio.md) has fourteen arithmetic/validation tests,
including independent reconciliation of every daily observation, and seven browser scenarios
on desktop and reduced-motion phones. They cover periods, composite filters, sorting, detail
fees, keyboard focus, authenticated navigation, loading, malformed/unavailable sources, retry,
empty records, absent positions/trades and long notes. Widths 390, 768, 1024 and 1440px and
light/blue and dark/neutral are checked. The full command record is in the
[plan](../plans/completed/portfolio-demo.md). Repository checks and production builds pass, and
the original full local browser suite passed all 52 tests (desktop and phone emulation).
The [analytics extension](../plans/completed/portfolio-analytics.md) and its follow-up pass
`pnpm check`, the Next production build and all 14 targeted Portfolio browser tests. They add net profit-factor
and payoff calculations, gross-to-net waterfall reconciliation, hedge-preserving exposure,
asset totals, shared chart dates and contributor-to-trade navigation.
Screenshots cover the new blocks and both existing themes. The follow-up verifies non-interactive
KPIs, all four Performance metrics and their units, and scrolling to the last section across
periods, filters, widths and sidebar states. The full smoke run also passed all 44 non-Portfolio
tests after the shared dashboard scroll-container fix. Two new Portfolio test failures came
from focusing an unselected segment before testing arrows; after correcting the keyboard
setup, the 12 Portfolio cases passed on the same application build.

The Metrics dashboard follow-up adds previous-period comparison with independent realized
baselines and drawdown peaks, rejects incomplete prior windows, and checks the four value tabs
at 390, 768, 1024, 1280 and 1440px. Native chart tables remain accessible inside a clipped
wrapper: the first comparison test exposed their intrinsic width enlarging a 390px document
to 595px. The wrapper fix preserves table semantics and passes the existing bottom-of-page
scroll check with comparison enabled. Source failures, retry and empty states remain covered.

The P&L waterfall follow-up passes `pnpm check`, the production web build and 18 targeted
Portfolio browser tests. It verifies mouse preview and restoration, click/touch selection,
keyboard wrapping, precise equity shares, trade-drawer focus (including a previewed trade),
animated bar geometry with ordinary motion and immediate updates with reduced motion. Zero
and losing-only bridges stay finite and contain the expected contributions. Screenshots cover
dark and light themes, and containment checks include 320, 390, 768, 1024 and 1440px.

The [Small multiples follow-up](../plans/completed/portfolio-small-multiples.md) passes
`pnpm check` (51 web unit tests), the production web build and all 22 targeted Portfolio browser
cases. Tests exercise eight selected assets from nine, selection persistence and both limits,
negative and flat results, shared/independent geometry, synchronized mouse/touch/keyboard
readings, horizontal touch scrubbing and vertical page scrolling. Frame samples verify scale
and sort animation with normal motion, and immediate changes with reduced motion. The existing
source failure/retry, drawer, Performance and bottom-of-page regression cases continue to pass.
Screenshots cover three and eight panels, both themes and responsive containment at 320–1440px.
Catalog validation requires bounded, complete daily marks. The subsequent eight-asset fixture
adds BNB, AAVE, AVAX, LINK and UNI with 20 closed trades; `pnpm check` and the same 22 browser
cases pass with all eight panels displayed by default. Expected totals, trade counts and
comparison values match the expanded source. The ninth-asset case still verifies the cap and
selection persistence. Dark desktop and light phone screenshots cover the expanded fixture.

This is evidence for an interface over fictional records. Real portfolio accounting, imports,
deduplication, owner isolation and live-source freshness remain unimplemented. No API contract
or database migration is added by this screen.

## Portfolio chart presentation (2026-10-13)

The [chart presentation follow-up](../plans/completed/portfolio-chart-presentation.md) passes
`pnpm check`, `pnpm build`, 109 web unit tests and 47 targeted Portfolio browser cases.
One mouse-only scenario is deliberately skipped for mobile; its desktop case passes.
Coverage includes previous-window percentages with negative/zero references, drawdown points,
left axes, the three-line daily tooltip and exact responsive type sizes, closed-trade top-eight
membership, sparse/empty periods, full-window flat detection, smooth portfolio context beside
stepped asset P&L, and waterfall height/gray endpoints. Existing comparison, source failures,
retry, drawer, scroll and touch/keyboard scenarios continue to pass. Captures cover light/dark
at 320–1440px with regular and reduced motion. These remain local checks of fictional data.

The same-day visual refinement uses a compact 14/18/14px tooltip, neutral Performance amounts,
asset controls aligned with the title, and explicit previous-window labels. `pnpm check`, the
web production build and all 24 Performance/asset browser cases pass after these changes.
The linked validation record includes the follow-up logs and reviewed screenshots.

The 2026-10-14 Performance tooltip correction shows the previous-day line only while Compare
is enabled and reduces its type to 12/16/12px. `pnpm run setup`, `pnpm check`,
`pnpm --filter @dexera/web build` and
`pnpm smoke tests/e2e/portfolio.spec.ts --grep 'Performance shows|Performance compares' --workers=2`
pass. All four desktop/mobile cases cover enabling and disabling Compare for each metric,
the first point's unavailable prior day, unavailable comparison history, keyboard/touch/mouse
readouts and containment at 320, 390, 768, 1024 and 1440px. Dark/light captures are saved under
`.artifacts/performance-tooltip-2026-10-14/` using `DEXERA_ARTIFACT_DIR`; these are local checks.

The Equity change readability follow-up matches its ratio tooltip surfaces to Performance,
measures axis-label widths and uses visible solid guides. `pnpm check`, the web production
build and 33 Performance/waterfall browser cases pass, with one mouse-only mobile skip.
Coverage compares tooltip styling in both themes and checks USD/percentage tick containment
at 320–1440px; reviewed screenshots and logs are recorded in the same validation record.

PR #145's [initial CI run](https://github.com/dexera-hq/dexera/actions/runs/38281802586)
exposed an incorrect animation target: the starting-equity bar occupies the same fraction of
both cropped domains. The period-morph check now samples realized gains, whose height changes,
while retaining the animation and reduced-motion assertions. The affected browser case passes
three desktop and three mobile runs with `--grep 'animates period changes' --repeat-each=3`.
The [next CI run](https://github.com/dexera-hq/dexera/actions/runs/38360271658) passed that
animation assertion but exhausted the default 30-second test budget during the five-width,
two-unit matrix. Its trace shows successful checks up to the deadline. This scenario alone
now has a 60-second budget; all assertions and the workflow timeout remain unchanged.

## Portfolio daily workflow (2026-10-18)

The [workflow follow-up](../plans/completed/portfolio-workflow.md) passes `pnpm check` and
the production build. The expanded Portfolio/Terminal browser run passes 98 cases, skips
one existing mouse-only mobile case, and exposes a keyboard-to-touch focus regression.
After its focused fix, the original scenario passes on both profiles and all 18 asset/workflow
cases pass. The new scenarios verify persistent period controls from history, truthful
pending/error/retry states, unchanged current holdings, native anchors, short/empty history,
and visible keyboard focus after navigation and asset drill-down. No assertions were removed
and no timeout was increased.

The same run verifies the shared dashboard scroll-wrapper correction against all 22 Terminal
cases. Desktop/mobile scroll checks cover 390, 768, 1024 and 1440px; manual captures cover both
themes. These are local simulation checks, not remote CI, deployment, physical-device or
measured trader-usability evidence. Commands, failures and artifact paths are recorded in
the completed plan.

## Full wallet history

The [full history verification](../plans/completed/complete-wallet-history.md) covers a real
public-data replay and an unattended migration from seven to 29 closed trades. Rust exercises
paging and unavailable history. Local D1 exercises revision conflicts, owner isolation, lease
expiry and deletion of wallet parts and queued jobs.

## Manual market replay (2026-12-12)

Rust covers the full fixture catalog, opening executions, subsequent scale-ins and partial exits, hourly settlement timing, costs, owner isolation, gaps and changed underlying data. Built-browser coverage includes chart selection without a wallet, comparison after exit, returning to the exact trade, unavailable history and retry after an outage. A browser-clock test changes playback speed while waiting and while a frame is pending, then checks minute order, pause and manual stepping. The portfolio flow checks that another trade and a reload restore the last speed. An unsupported cookie value falls back to 1×. Rust checks the successor against the wallet history, including ties, incomplete records, missing fills, the last trade and a foreign account. Browser tests navigate directly by keyboard and touch, verify the opening clock and saved speed, and check that the new decision hides both the comparison and the following trade. See the [initial interaction evidence](../plans/completed/replay-interaction.md) and the [playback, calendar and portfolio return checks](../plans/completed/replay-playback.md).

Replay interval tests cover closed UTC boundaries, partial OHLCV, missing minutes, stale requests and unchanged fills. Browser coverage switches all five scales on spot with RSI, opens a daily chart from a historical portfolio trade, and switches views while an autoplay minute is in flight. Older chart context depends on the market adapter's available native history.
