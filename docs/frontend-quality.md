# Frontend quality gates

Dexera keeps frontend quality reports inside the repository and Cloudflare. `pnpm check` runs
coverage thresholds and the production build asset budgets; `pnpm test:e2e` runs Chromium
journeys, automated accessibility scans, and responsive media request checks. No report is sent to
an external coverage, accessibility, analytics, tracing, or logging service.

## Coverage and asset budgets

Run `pnpm coverage` for the four package summaries. The web, contracts, and localization suites use
V8 coverage. The API uses Istanbul because its tests execute in workerd, where native V8 coverage
is unavailable. Reports are written below the ignored root `coverage/` directory. Threshold and
asset-budget changes are committed reviewable changes; never lower them merely to make CI pass.

The web production build writes `apps/web/dist/asset-report.json` and checks
`apps/web/asset-budgets.json`. Route totals represent the static dependency graph needed for the
landing, public, largest authentication, member, and administrator states. Each initial ceiling is
the optimized measured value plus 5%, rounded up to a KiB. New locales that require non-Latin font
files must include an explicit reviewed budget update.

## Manual accessibility review

Automated axe scans fail on serious and critical findings but cannot replace a manual review. For
every material interface release, review both English and French and record the reviewer and date
in the pull request:

- Complete landing, registration, sign-in, workspace, and administrator journeys using only the
  keyboard. Confirm a visible focus indicator, logical focus order, and no keyboard traps.
- Open menus, sheets, confirmations, and validation errors. Confirm focus enters, remains within,
  and returns from overlays correctly, and that status/error messages are announced.
- Test at 200% and 400% browser zoom and at a 320 CSS-pixel viewport. Confirm content reflows without
  loss, overlap, clipped controls, or two-dimensional page scrolling.
- Enable reduced motion at the operating-system level. Confirm the video becomes a still image and
  no information depends on animation.
- Review landmarks, headings, controls, forms, tables, dialogs, live regions, and route changes with
  VoiceOver in Safari and Chrome. Confirm labels and reading order make sense without visual context.

Accessibility exceptions are not a baseline mechanism. Any temporary exception must identify one
route, axe rule, exact target selector, reason, owner, and objective removal condition. The test
helper rejects exceptions that no longer match.

## Cloudflare Web Analytics and Core Web Vitals

Before the first production deployment containing the analytics CSP allowance, a release operator
must open **Workers & Pages > dexera-web > Metrics** and enable Web Analytics. Use Cloudflare's
automatic Pages injection; do not add a manual beacon snippet. The production smoke check requires
the managed beacon after deployment.

Only Cloudflare's standard performance beacon is allowed. Do not add custom events, query strings,
identifiers, cookies, session or administrator payloads, tracing, or external exports. Automatic
collection posts to the same-origin `/cdn-cgi/rum` path; the CSP intentionally does not allow a
manual cross-origin analytics endpoint.

After the first complete seven-day window with enough traffic for Cloudflare to display p75 values,
replace the pending cells below and add the observed date range. Keep GitHub issue #79 open until
this baseline is committed.

| Scope                   | Date range | p75 LCP | p75 INP | p75 CLS |
| ----------------------- | ---------- | ------: | ------: | ------: |
| Overall                 | Pending    | Pending | Pending | Pending |
| Landing (`/en`, `/fr`)  | Pending    | Pending | Pending | Pending |
| Authentication          | Pending    | Pending | Pending | Pending |
| Member workspace        | Pending    | Pending | Pending | Pending |
| Administrator workspace | Pending    | Pending | Pending | Pending |

Investigate any complete seven-day window whose p75 LCP exceeds 2.5 seconds, p75 INP exceeds 200
milliseconds, or p75 CLS exceeds 0.1. Use Cloudflare's route and element breakdown to isolate the
regression; do not export the data or introduce external telemetry.
