# Portfolio open exposure sunburst

Owner: Dexera maintainers | Reviewed: 2026-10-16

## Objective and scope

Replace only Open exposure's table and bar with a two-level, interactive sunburst:
instrument pairs inside, long/short outside, and a compact gross/net/long/short summary.
Clicking a pair zooms into its sides. The centre and breadcrumb return to all pairs.
Current notional remains independent of the performance period and history filters.

The owner's approved plan uses the public [Arc sunburst preview](https://uiarc.dev/components/sunburst)
as the interaction reference. No gated source is used. Reuse installed Arc counters and
motion tokens with feature-owned SVG geometry and CSS modules.

## Acceptance criteria

- Rust aggregates exact pair and side amounts; hedged legs retain their gross exposure.
- The API adds pair exposure without removing the current totals or asset breakdown.
- Hover, legend, keyboard and touch inspect the same values; pair zoom and return animate
  continuously and support interruption. Reduced motion skips travel and counting.
- Live snapshots retain the selected pair; removing it returns to the overview. A zero side
  has a legend value without a fabricated sector. Empty exposure has an explicit state.
- Both themes fit 390, 768, 1024 and 1440px. The 340px chart stacks below 640px of content width.
- The compact summary follows zoom, not hover. The accessible table exposes exact amounts.

## Steps and evidence

- [x] Inspect current checkout, accounting, snapshot transport, Arc documentation and public preview.
- [x] Add Rust pair aggregation and regenerate contracts; test reconciliation and query independence.
- [x] Implement the sunburst, interactions, live-state preservation and responsive presentation.
- [x] Run static checks, builds, targeted browser checks and visual review.
- [x] Update product conventions, UI Sources and quality evidence, then complete this plan.

## Decisions

- Pair ids are actual instrument ids, for example BTC-PERP, in alphabetical order.
- Chart areas represent gross notional. Long is green and short red through portfolio tokens.
- Pair and side geometry is presentation only; financial aggregation remains in Rust.
- No new package, storage migration, trading action or persistent chart preference is needed.
- Internal Pro spring parameters are unavailable; visual fidelity is assessed against the public preview.

## Validation

- `pnpm run setup`: passed with frozen dependencies, Rust prerequisites and Chromium.
- `cargo fmt --all` and `pnpm contracts:generate`: passed. OpenAPI, exported types and runtime
  validators include the bounded, additive `pairs` field; no migration or package was added.
- `cargo test --locked -p dexera-api portfolio::tests -- --nocapture`: all 18 targeted Rust
  unit tests passed, including the new aggregation case and extended hedge assertions.
- `pnpm exec tsx --test apps/web/tests/portfolio-exposure.test.ts`: all three contract/geometry
  cases passed.
- `pnpm check`: passed, including formatting, architecture/docs, contract freshness, type
  checks, 28 harness, 30 client, 94 web and 184 Rust tests, and native/wasm Clippy.
- `pnpm build`: passed for native Rust, the API Worker and Next production. The final frontend
  visual adjustments were rebuilt with `pnpm --filter @dexera/web build`.
- `DEXERA_ARTIFACT_DIR=.artifacts/exposure-final-2026-10-16 pnpm smoke
tests/e2e/portfolio-exposure.spec.ts tests/e2e/portfolio.spec.ts
tests/e2e/portfolio-live.spec.ts tests/e2e/portfolio-assets.spec.ts
tests/e2e/portfolio-waterfall.spec.ts tests/e2e/portfolio-scroll.spec.ts --workers=2`:
  65 passed, one existing mouse-only mobile skip. Both projects cover the existing Portfolio
  navigation, source errors/retry, performance, waterfall, assets, filters, drawers and scroll.
- Focused exposure reruns use the same `pnpm smoke tests/e2e/portfolio-exposure.spec.ts
--workers=2` command under `.artifacts/exposure-verified-2026-10-16/` and
  `.artifacts/exposure-capture-2026-10-16/`. All eight desktop/mobile scenarios pass after the
  final refinements. The intermediate exposure/live run passed all 14 cases under
  `.artifacts/exposure-rerun-2026-10-16/`.

### Initial failures and corrections

The first browser run passed four cases and failed four (two scenarios on both projects).
The installed Motion `useReducedMotion` samples the preference on mount, so switching the OS
preference during an animation did not stop it. The feature now subscribes with
`useSyncExternalStore`; changing the preference stops the geometry spring and remounts the
installed counter at its final value. The other scenario used programmatic focus immediately
after a mouse click, which did not establish keyboard focus. It now uses real arrow-key
navigation; inspection also explicitly clears stale pointer hover. All affected cases pass.
Original traces remain in `.artifacts/exposure-2026-10-16/`.

### Visual and interaction review

The public Arc preview was inspected through native browser interaction and then an isolated
Playwright browser at `https://uiarc.dev/components/sunburst`. Overview, legend hover,
Platform drill-down, keyboard/leaf inspection and centre return were exercised. Light/dark
reference captures and the final local captures are retained under
`.artifacts/exposure-review-2026-10-16/visuals/playwright/exposure/`.

The implementation follows the observed central hole/340px outer geometry, curved labels,
foreground text with a surface outline, synchronized hover, branch dimming, floating tooltip,
rolling readout and changing ring thickness. Motion uses the installed smooth spring, starting
from the current painted frame on interruption. Frame samples verify multiple intermediate
states, a continuous reversal, preserved DOM identity and immediate reduced-motion geometry.
Root, pair and inspection captures were reviewed in both themes; the responsive matrix checks
390, 768, 1024 and 1440px and the actual 640px content-width breakpoint. Exact amounts,
two fixed levels and a zoom-only summary deliberately adapt Arc to exposure. Tiny pair labels
hide, balanced hedges preserve both halves, and empty/zero sides have no fabricated area.

The public preview is a behavioural reference, not evidence of identical internal spring
parameters. No gated Pro source was accessed. This work is implemented and verified locally;
remote CI, merging and deployment are outside this change's evidence.

## CI follow-up: PR #151

The [initial CI run](https://github.com/dexera-hq/dexera/actions/runs/38893398069) passed
static checks, accounting tests and builds, but failed the mobile alert lifecycle scenario:
133 browser cases passed, two were skipped, and the Edit button disappeared after a restart's
second notification. Six local repeats of the original scenario passed, so the fix targets
response ordering rather than increasing the timeout or adding retries.

A controlled regression holds the restart HTTP response until the real Worker SSE delivers
the second trigger. Before the fix, this fails on desktop and mobile: the late active record
overwrites the newer triggered record, while the stream has already sent that revision and
does not repeat it. The alert provider now reconciles complete records by update timestamp
and monotonic trigger count. Single/bulk mutation responses and stream snapshots keep newer
known records; snapshots still own membership and ordering. No API or storage change is needed.
Unit cases cover stale mutations, same-millisecond triggers, newer edits and snapshot deletion.

Validation: `pnpm check` (including 97 web unit tests) and `pnpm build` pass. The complete
Alerts browser file passes 15 desktop/mobile cases with one existing phone-only layout skip;
both controlled response-ordering regressions pass. Subsequent remote results are tracked in
[PR #151's checks](https://github.com/dexera-hq/dexera/pull/151/checks).
Initial failure evidence is retained under
`.artifacts/ci-151-initial/`, controlled pre-fix failures under `.artifacts/ci-151-race-before/`,
and the fixed Alerts run under `.artifacts/ci-151-alerts-fixed/`.

The [next remote run](https://github.com/dexera-hq/dexera/actions/runs/38900880969) passed the
original alert lifecycle and both controlled regressions. It exposed a separate test race in
Portfolio's manual reconnect scenario: enabling the stream before clicking Retry allowed
automatic recovery to remove the button while Playwright was waiting to click it. Recovery
now becomes available when the explicit retry starts its snapshot request, preserving every
snapshot/reconnect/session-revocation assertion and the existing test timeout.

That run passed 135 browser cases with two existing skips and this single failure; browser
verification took 15.3 minutes and the job finished in almost 20 minutes before it could run
the Cloudflare bundle stage. The job-wide budget is now 30 minutes to fit complete verification
and both bundle builds on hosted runners. Individual test deadlines, assertions and zero
retries remain unchanged. Local `pnpm check:bundles` also passes.

The corrected reconnect scenario passes three consecutive desktop and three phone runs with
`CI=true pnpm smoke tests/e2e/portfolio-live.spec.ts --grep 'interrupted stream'
--repeat-each=3 --workers=2`. Artifacts are in `.artifacts/ci-151-reconnect-fixed/`.
