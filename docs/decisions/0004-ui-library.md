# ADR 0004: Arc as the primary UI library

Owner: Dexera maintainers | Reviewed: 2026-12-08

Status: accepted on 2026-10-08 by the owner's request; amended on 2026-10-09 to a single
styling system, on 2026-10-11 to add meaningful portfolio colors and on 2026-12-08 by
[ADR 0021](0021-rare-ui.md), which prefers Rare UI for some places. Amends the beUI and Tailwind defaults in [ADR 0001](0001-foundation.md).

## Decision

Use [Arc](https://uiarc.dev/) components and blocks first, except where
[ADR 0021](0021-rare-ui.md) prefers Rare UI. Use another registry only for a specific pre-made
component that neither offers. Use the free Hugeicons set for every icon.
The surfaces and controls stay neutral: Arc's dark theme with the neutral accent, overridden in
`apps/web/src/app/theme.css`. Arc's agent skill and MCP server are configured in the repository
so coding agents follow its component choices and design rules.

## Consequences

Styles are CSS modules on Arc's semantic CSS variables, for Arc components and Dexera's own
alike. Tailwind and the one beUI button were removed on 2026-10-09: the status page was their
only user, and two styling systems would let the theme drift. A component from a
Tailwind-based registry is ported to a CSS module on the same variables; reintroducing Tailwind,
with its theme mapped to those variables, needs a recorded decision. Registry source is checked in; provenance, hashes and
deliberate changes are recorded in [UI sources](../../apps/web/UI-SOURCES.md). Arc Pro items
are licensed separately and are not used.

## Portfolio color amendment (2026-10-11)

At the owner's request, portfolio data uses color to communicate meaning: positive P&L in
green, negative P&L and drawdown in red, fees in red, equity in blue and comparisons in
violet. Fees were changed from amber to red at the owner’s request on 2026-10-12 to reflect
their negative effect on equity. Long/short labels and exposure use green/red with explicit labels, amended at the owner’s
request on 2026-10-12. P&L color follows its actual result independently of direction. Zero and unavailable results stay neutral. Signs, amounts, labels and dashed comparison
strokes remain readable without relying on hue. Tokens derive from Arc's theme-aware status
and series palette; they do not change surfaces, controls or accounting.

## Wallet card inks (2026-12-01)

At the owner's request for a more creative wallet experience, each connected wallet is drawn as a
card whose engraving and ink come from its shortened address. The inks are the chart's line
colors, never the gain and loss colors, and tell wallets apart beside their name and address. How
much of a card is inked shows how much of its history was read, beside the progress in words.

## Loading states exception (2026-11-29)

At the owner's request, loading states use Skullet although Arc has a `skeleton`
([ADR 0013](0013-skullet-loading.md)). Arc's `skeleton` stays only as a part of its `line-chart`.
