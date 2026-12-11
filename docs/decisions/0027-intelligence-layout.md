# ADR 0027: Intelligence's overview layout, per browser for now

Owner: Dexera maintainers | Reviewed: 2026-12-11

Status: accepted on 2026-12-11 by the owner's request for a customizable Intelligence overview,
kept in the browser, with a layout type that can move to the API later. Relates to the open
decision "Chart drawings across devices" ([open decisions](open.md), ADR 0010).

## Context

Intelligence opens on an overview: a card for each module (news, outlook, positioning, funding,
seasonality, calendar) that the reader moves, resizes, hides and adds back. The order and sizes
are a preference, not account data, and nothing else reads them. Chart drawings and settings are
in the same position: they live in `localStorage` until an API store for per-account preferences
is chosen, which is an open decision with its own costs (a D1 table, a writer counted against the
budgets of ADR 0022, size limits).

The page's other choices (news view, topics, row style, the quiet switch, the futures picked) are
in the `dexera_intelligence` cookie, read on the server so the first render matches. A layout is
larger, changes by small steps while dragging and needs nothing from the server.

## Decision

- **`localStorage`, one key.** The layout is stored under `dexera.intelligence.layout` as
  `{ version: 1, modules: [{ id, size, hidden }] }`, every module exactly once
  (`features/intelligence/layout-model.ts`). Sizes are four snapped spans: small (1 by 1), wide
  (2 by 1), tall (1 by 2) and large (2 by 2).
- **Validated on read.** `parseLayout` runs migrations from older versions, refuses a later or
  malformed version, drops unknown and repeated modules, gives a bad size its default and appends
  missing modules at their default size. Text that is not JSON or holds no valid module falls back
  to the default layout. A store that throws (private windows, quota) keeps the layout in memory.
- **The server renders the default, hidden.** The grid is drawn invisible until the stored layout
  is read with `useSyncExternalStore`, so cards never jump. Tabs share the layout through the
  `storage` event.
- **Place in the address.** The section shown and the market followed are `?view=` and
  `?market=`, so a link opens the same place. Unknown values open the overview on every market.
- **API later.** The layout type and `layoutOf` (validate and migrate) are the contract an API
  store would accept. Moving it is part of the open decision on per-account preferences, which
  this row now names alongside chart drawings.

## Consequences

A layout does not follow the reader to another browser or device, and clearing site data resets
it. No D1 table, route or writer is added, so the budgets are unchanged. Changing the shape means a
new version with a migration in `MIGRATIONS`, unit tested, never reading an old version as a new
one.
