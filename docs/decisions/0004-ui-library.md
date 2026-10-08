# ADR 0004: Arc as the primary UI library

Owner: Dexera maintainers | Reviewed: 2026-10-09

Status: accepted on 2026-10-08 by the owner's request; amended on 2026-10-09 to a single
styling system. Amends the beUI and Tailwind defaults in [ADR 0001](0001-foundation.md).

## Decision

Use [Arc](https://uiarc.dev/) components and blocks first. Use another registry only for a
specific pre-made component that Arc does not offer. Use the free Hugeicons set for every icon.
The theme is black and white: Arc's dark theme with the neutral accent, overridden in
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
