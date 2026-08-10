# Dexera web UI system

The web package is a statically exported Next.js App Router client. Its home page is the
deterministic proof for Dexera's compact, provenance-aware interface system; it is not a live market
workflow.

## Ownership and imports

- `components/ui` contains reviewed, locally owned shadcn source. Native HTML backs simple
  controls; Base UI is permitted only here for composite keyboard, focus, positioning, and dismissal
  behavior.
- `components/patterns` contains reusable Dexera product compositions. Product code imports these
  two layers rather than Base UI or a parallel primitive library.
- The `pnpm ui:boundary` gate rejects direct Base UI imports outside the UI layer and alternative
  shared component directories.

The shadcn CLI is a pinned scaffolding tool, not a runtime design system. Add only a required
component, review its complete diff, preserve Dexera's public API and tokens, and never use a forced
bulk overwrite after customization. The Base UI-backed Toast is intentional even though the current
shadcn Toast scaffold recommends Sonner.

## Visual and behavior contract

Global CSS owns semantic shadcn tokens plus Dexera status, chart, density, elevation, and brand
tokens. The default theme is light: white and off-white surfaces, near-black type, fine neutral
separators, and the approved lime-to-green accent. Status, freshness, uncertainty, provenance, and
availability always include copy or an icon rather than color alone.

Controls are compact by default. Every interactive control needs an accessible name, a visible
focus state, keyboard operation, and predictable focus restoration. Motion is short and functional;
the global Motion provider and CSS both respect `prefers-reduced-motion`.

## Fixtures and states

The showcase reads `fixtures/ui/v1/fx-dashboard.json`. Fixture prices remain decimal strings,
symbols use canonical `BASE/QUOTE`, and timestamps are UTC RFC3339. The scenario selector proves
ready, loading, empty, error, stale, partial, unavailable, and insufficient-data behavior without a
provider connection or server secret.

## Verification

Run component tests with `pnpm --filter @dexera/web test`. Install the pinned Chromium build once
with `pnpm --filter @dexera/web exec playwright install chromium`, then run browser smoke tests with
`pnpm test:e2e`. Repository handoff still requires `pnpm format`, `pnpm check`, and `pnpm run ci`.
