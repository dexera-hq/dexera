# ADR 0010: Dexera's own canvas chart

Owner: Dexera maintainers | Reviewed: 2026-10-11

Status: accepted on 2026-10-11 by the owner's request to build the chart in house. Supersedes
[ADR 0007](0007-interim-chart-library.md).

## Context

The terminal drew candles with TradingView Lightweight Charts behind Dexera's own props, as
an interim choice. The product needs a chart that people draw on with a toolbox (rectangle,
freehand, Fibonacci and more to come), that switches between ways of drawing the price (candles
and a line now, more later) and that takes indicators (moving averages and RSI now, volume
profile and more complex ones later), while staying live, fast on phones and in the black and
white theme. The library offers no drawings, and every extension would have fought its model.

## Decision

`components/chart` is a canvas chart with no charting dependency:

- `engine.ts` (`ChartEngine`) is plain TypeScript. It owns two stacked canvases, the base layer
  (grid, series, indicators, drawings, axes) and an overlay (live price line and label with the
  candle's countdown, crosshair, the line view's tick ripple), and redraws each only when it is
  marked dirty, once per animation frame. Pointer moves redraw the overlay alone.
- Only visible bars are visited. Candles and volume are batched into one path per color and
  drawn in device pixels, so a frame costs two fills however many bars show, and edges stay
  crisp at any zoom and pixel ratio.
- The time axis works in bar indices (bar spacing and the index at the right edge), so gaps
  and history loads cannot distort it; drawings keep anchors as time and price, so they stay on
  their candles through scrolling, zooming, history loads and interval changes.
- Series views, indicators and drawing tools are plugins behind three contracts
  (`series/series.ts`, `indicators/indicator.ts`, `drawings/drawing-tool.ts`), listed in a
  `ChartRegistry` that the chart takes as a prop. Dexera's own are one file each; a caller adds
  its own with `extendRegistry`. The engine, the controls and the storage parsing read
  everything about a plugin from the registry, so adding one changes nothing else. Every plugin
  shares one base (`plugin.ts`: a stable `type` stored with the user's data, a `name` and an
  icon).
- Plugins declare their options as data (numbers with bounds, choices, toggles). That one
  declaration gives the plugin its settings form, validation of stored values and typed values
  in its own code.
- Indicators are instances (id, type, options, color, hidden), so one kind can be on the chart
  several times with different options. A definition creates a study per instance. Studies
  compute incrementally, so a live tick recomputes only the newest values, and describe their
  output as plots (lines, histograms, bands, levels and zones) that the chart renders, scales
  and labels. Most indicators are therefore only arithmetic, and values computed elsewhere (a
  worker, a strategy, the API) can draw the same way. A `draw` hook covers what plots cannot
  describe; the visible range volume profile uses it. Indicators sit over the price, in a strip
  along its bottom, or in a pane of their own with its own scale.
- Drawing tools declare their toolbox category, how many anchors are placed (or a freehand
  path), how they draw and what counts as touching them. The engine places, selects, moves,
  reshapes, hides, undoes and stores every tool the same way. The toolbox shows one button per
  category with the tool picked from it last, and the rest in a menu beside it, so new tools do
  not lengthen it.
- React renders only the controls (`chart.tsx`, with `toolbox.tsx`, `legend.tsx`,
  `drawing-bar.tsx`, `indicator-picker.tsx` and `options-form.tsx`): the Arc floating button group as the toolbox
  and view switch, Arc's command palette in a dialog as a searchable indicator picker, Arc
  popovers for indicator and drawing settings, a draggable floating toolbar for the clicked
  drawing, and a legend fed by an external store, so a
  pointer move re-renders the legend and nothing else. Live bars go to the engine imperatively
  (`ChartHandle.update`), as before.
- Motion explains changes: the price scale eases to its new range, the newest close eases to the
  live price, panning keeps its momentum and zoom buttons glide. Reduced motion turns all of it
  off.
- Colors come from Arc's tokens at runtime (`theme.ts`). Indicators and drawings hold a palette
  index (the ink, or one of five muted `--chart-line-*` tokens added to `theme.css`), so they
  follow the theme, unless the person picks a color of their own for a drawing in Arc's color picker
  (in its toolbar for now), which is kept as hex. `PALETTE` (`palette.ts`) lists the tokens once; the index type, the canvas colors
  and the default swatches follow it.

The terminal keeps the chart's settings and each market's drawings in the browser
(`features/terminal/use-chart-preferences.ts`), parsed and bounded when read back.

## Consequences

- Lightweight Charts is removed, with its attribution logo and notice.
- Dexera owns chart correctness: the pure parts (scales, ticks, time and index conversion,
  indicators, hit tests, path simplification, storage parsing) are unit tested, and the smoke
  suite draws, switches views and reloads.
- Drawings live in one browser. Keeping them per account, across devices, needs a store in the
  API; a shared computer keeps them after sign out until then.
- Every registered indicator is tested against a full recompute after ticks and new bars, and
  every drawing tool is tested to hit its own anchors, so a new plugin is checked by being
  registered.
- User-written indicators (from strategies or the marketplace) must not run in the page. They
  can compute in a sandbox, such as a worker, and hand the values to a study that plots them and
  calls `invalidate` when they arrive; how they are sandboxed is still to decide.
