# ADR 0007: Lightweight Charts as the interim chart renderer

Owner: Dexera maintainers | Reviewed: 2026-10-11

Status: superseded on 2026-10-11 by [ADR 0010](0010-own-chart.md), Dexera's own canvas chart.
Accepted on 2026-10-09 as an interim choice; the library and its wrapper are removed.

## Decision

The terminal draws candles and volume with
[TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts) 5.2.1
(Apache-2.0), pinned exactly. It is wrapped by `components/trading-chart`, whose props and
`ChartBar` type are Dexera's own: callers never import the library, so replacing the renderer
touches one component. The library loads with a dynamic import on the client only.

- Licence: the attribution logo stays enabled (`layout.attributionLogo`), which the licence's
  notice requirement accepts; the notice is recorded in [UI sources](../../apps/web/UI-SOURCES.md).
- Theme: colors are read from Arc's tokens at runtime and converted to rgba for the canvas,
  so the chart follows the black and white theme without hard-coded colors.
- Live updates go to the chart imperatively (`update`), so a tick does not re-render React.

## Consequences

Drawings and indicators from the product requirements are not provided by this wrapper. The
own component must keep the `TradingChart` props or migrate its single caller.
