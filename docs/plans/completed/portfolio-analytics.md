# Portfolio analytics

Owner: Dexera maintainers | Reviewed: 2026-10-11

## Objective

Extend the existing fictional portfolio with useful trade and exposure analytics, using the
user-selected public Arc block previews as interaction references. Preserve the concise UI
copy, authentication boundary, existing accounting and public fixture. No API, real funds,
wallet integration or forecasting is in scope.

## Acceptance

- KPI selection reveals a chart and an asset/side breakdown, with a keyboard return path.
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
No full non-Portfolio smoke rerun, remote CI, publication, wallet or deployment is claimed.
The selected block interactions are adapted; the UI is not a pixel-identical Pro-source copy.
