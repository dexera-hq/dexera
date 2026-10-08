# ADR 0004: Arc as the primary UI library

Owner: Dexera maintainers | Reviewed: 2026-10-08

Status: accepted on 2026-10-08 by the owner's request. Amends the beUI default in
[ADR 0001](0001-foundation.md).

## Decision

Use [Arc](https://uiarc.dev/) components and blocks first. Use beUI or another registry only for
a specific pre-made component that Arc does not offer. Use the free Hugeicons set for every icon.
The theme is black and white: Arc's dark theme with the neutral accent, overridden in
`apps/web/src/app/theme.css`. Arc's agent skill and MCP server are configured in the repository
so coding agents follow its component choices and design rules.

## Consequences

Arc components use CSS modules and semantic CSS variables. Tailwind remains available and maps
its colors to the same variables. Registry source is checked in; provenance, hashes and
deliberate changes are recorded in [UI sources](../../apps/web/UI-SOURCES.md). Arc Pro items
are licensed separately and are not used.
