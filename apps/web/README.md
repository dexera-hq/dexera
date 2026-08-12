# Dexera web client

The web package is a statically exported Next.js App Router client. The localized `/dashboard/`
route is the first product surface and reads the private same-origin instrument catalog. The `/ui/`
route remains the deterministic proof for Dexera's compact, provenance-aware interface system.

## Localization and public origin

Every public page is statically exported beneath an explicit BCP 47 locale prefix. The supported
locales, default locale, public routes, Open Graph locale codes, and `dexera_locale` preference
cookie live in `i18n/config.ts`. Message catalogs live in `i18n/messages/<locale>.json` and use the
`common`, `home`, `dashboard`, `ui`, and `metadata` namespaces. Catalogs must have identical keys and
node shapes; there is no cross-language message fallback.

To add a locale, add it to the registry and supply a structurally complete catalog. Route generation,
locale switching, SEO alternates, sitemap entries, and Worker negotiation consume the registry.
Canonical symbols, provenance identifiers, schema versions, and UTC RFC3339 machine values are not
translated. The synthetic fixture's source text also remains unchanged; locale catalogs provide its
review-only display summaries.

Production builds require `DEXERA_PUBLIC_ORIGIN` to be a credential-free HTTP(S) origin without a
path, query, or fragment. For example:

```sh
DEXERA_PUBLIC_ORIGIN=https://dexera.invalid pnpm --filter @dexera/web build
```

CI uses the reserved `.invalid` origin; deployment supplies the real public origin. Human-readable
timestamps render in UTC in static HTML and initial hydration, then update to the browser's validated
IANA time zone. Their `dateTime` attributes always retain the original UTC RFC3339 value.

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

The dashboard loads `/api/v1/catalog`, validates the complete response contract in the browser, and
renders API-unavailable and contract-invalid failures separately. It shows no market values for
unavailable or intentionally excluded instruments. The required empty state represents a search
with no matches; an empty API catalog violates the versioned contract.

The `/ui/` showcase reads `fixtures/ui/v1/fx-dashboard.json`. Fixture prices remain decimal strings,
symbols use canonical `BASE/QUOTE`, and timestamps are UTC RFC3339. The scenario selector proves
ready, loading, empty, error, stale, partial, unavailable, and insufficient-data behavior without a
provider connection or server secret.

## Verification

Run component tests with `pnpm --filter @dexera/web test`. Install the pinned Chromium build once
with `pnpm --filter @dexera/web exec playwright install chromium`, then run browser smoke tests with
`pnpm test:e2e`. The browser suite builds the static export and serves it through the local Worker so
root negotiation and static 404 behavior are covered. Repository handoff still requires
`pnpm format`, `pnpm check`, and `pnpm run ci`.
