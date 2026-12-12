import assert from "node:assert/strict";
import test from "node:test";
import { ChartAverageIcon } from "@hugeicons/core-free-icons";
import { extend } from "../src/components/chart/drawings/drawing-tool";
import { FIBONACCI_LEVELS, fibonacciLevels } from "../src/components/chart/drawings/fibonacci";
import type { Frame } from "../src/components/chart/frame";
import { emaOf, rsiOf, smaOf } from "../src/components/chart/indicators/compute";
import { formatValue } from "../src/components/chart/indicators/format";
import { defineIndicator } from "../src/components/chart/indicators/indicator";
import { PRICE_SOURCES, priceOf, sourceOption } from "../src/components/chart/indicators/inputs";
import { volumeProfile } from "../src/components/chart/indicators/volume-profile";
import {
  barInterval,
  indexOfTime,
  indexOfX,
  priceStep,
  priceTicks,
  rightFor,
  simplify,
  timeOfIndex,
  upsertBar,
  widen,
  xOfIndex,
} from "../src/components/chart/math";
import { defaultOptions, parseOptions } from "../src/components/chart/options";
import {
  chartColor,
  DEFAULT_SWATCHES,
  INK,
  isPaletteIndex,
  lineColor,
  MAX_SWATCHES,
  nextColor,
  PALETTE,
  parseChartColor,
  storedColor,
} from "../src/components/chart/palette";
import { paintOf, plotsLegend, plotsRange } from "../src/components/chart/plots";
import {
  createRegistry,
  defaultRegistry,
  drawingCategories,
  extendRegistry,
} from "../src/components/chart/registry";
import { candles } from "../src/components/chart/series/candles";
import {
  changeItem,
  defaultSettings,
  drawingsFull,
  MAX_DRAWINGS,
  MAX_INDICATORS,
  newDrawing,
  newIndicator,
  parseDrawings,
  parseSettings,
  withHidden,
} from "../src/components/chart/settings";
import type { ChartTheme } from "../src/components/chart/theme";
import { countdown, TickCache, timeTicks } from "../src/components/chart/time-axis";
import { type ChartBar, type Drawing, PRICE_PANE } from "../src/components/chart/types";
import {
  adoptStored,
  MAX_MARKETS,
  parseStoredChart,
  type StoredChart,
  storedChart,
  withMarketDrawings,
} from "../src/features/terminal/use-chart-preferences";
import { reconnectDelay } from "../src/lib/sleep";

const HOUR = 3600;
const bars = (closes: number[], start = 1_700_000_000, step = HOUR): ChartBar[] =>
  closes.map((close, index) => ({
    time: start + index * step,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 1,
  }));

/** A wandering series with real ranges and volume, long enough for every default period. */
function walk(count: number, seed = 1): ChartBar[] {
  let state = seed;
  const random = () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
  let price = 100;
  return Array.from({ length: count }, (_, index) => {
    const open = price;
    price = Math.max(1, price + (random() - 0.5) * 4);
    return {
      time: 1_700_000_000 + index * HOUR,
      open,
      high: Math.max(open, price) + random(),
      low: Math.min(open, price) - random(),
      close: price,
      volume: 10 + random() * 90,
    };
  });
}

/** Equal values, NaN where the other is NaN, within floating point rounding. */
function assertClose(actual: readonly number[], expected: readonly number[], message: string) {
  assert.equal(actual.length, expected.length, message);
  actual.forEach((value, index) => {
    const other = expected[index] ?? Number.NaN;
    if (Number.isNaN(other)) assert.ok(Number.isNaN(value), `${message} at ${index}`);
    else
      assert.ok(
        Math.abs(value - other) <= 1e-9 * Math.max(1, Math.abs(other)),
        `${message} at ${index}`,
      );
  });
}

const THEME: ChartTheme = {
  background: "bg",
  text: "text",
  foreground: "ink",
  grid: "grid",
  border: "border",
  crosshair: "crosshair",
  label: "label",
  up: "up",
  down: "down",
  palette: ["#FFFFFF", "#C1C1C1", "#C2C2C2", "#C3C3C3", "#C4C4C4", "#C5C5C5"],
  font: "sans",
};

test("price ticks land on round steps within the range and respect the precision", () => {
  const step = priceStep(1000, 500, 50, 2);
  assert.equal(step, 100);
  assert.deepEqual(
    priceTicks({ min: 60_050, max: 60_420 }, step),
    [60_100, 60_200, 60_300, 60_400],
  );
  // A range finer than the precision never asks for sub-cent ticks.
  assert.equal(priceStep(0.0001, 500, 50, 2), 0.01);
  // A huge range for its step stops at a bounded count rather than hanging.
  assert.ok(priceTicks({ min: 0, max: 1e12 }, 1).length <= 200);
});

test("widening adds margins, and a flat range opens around its value", () => {
  const range = widen({ min: 100, max: 200 }, 0.1, 0.1);
  assert.ok(range.min < 100 && range.max > 200);
  assert.ok(Math.abs(range.max - 200 - (100 - range.min)) < 1e-9);
  const flat = widen({ min: 5, max: 5 }, 0.1, 0.1);
  assert.ok(flat.min < 5 && flat.max > 5);
});

test("times and bar indices convert both ways, past either end of the data", () => {
  const series = bars([1, 2, 3, 4]);
  const interval = barInterval(series);
  assert.equal(interval, HOUR);
  const first = series[0]?.time ?? 0;
  assert.equal(indexOfTime(series, first + 2 * HOUR, interval), 2);
  assert.equal(indexOfTime(series, first + 1.5 * HOUR, interval), 1.5);
  // Beyond the newest bar, and before the oldest, the interval extrapolates.
  assert.equal(indexOfTime(series, first + 6 * HOUR, interval), 6);
  assert.equal(indexOfTime(series, first - 2 * HOUR, interval), -2);
  for (const index of [-3, 0, 1.25, 3, 8.5]) {
    assert.equal(indexOfTime(series, timeOfIndex(series, index, interval), interval), index);
  }
});

test("moving average kernels match a direct computation and skip leading gaps", () => {
  const values = [3, 5, 4, 8, 10, 9, 12, 11, 15, 14];
  const out: number[] = [];
  smaOf(values, 3, out, 0);
  assert.ok(Number.isNaN(out[1] ?? 0));
  assert.equal(out[2], 4);
  assert.equal(out[9], (11 + 15 + 14) / 3);

  const fast: number[] = [];
  emaOf(values, 3, fast, 0);
  assert.equal(fast[2], 4);
  assert.equal(fast[3], 0.5 * 8 + 0.5 * 4);

  // A series that starts with gaps (an indicator of an indicator) seeds after them.
  const gapped = [Number.NaN, Number.NaN, ...values];
  const late: number[] = [];
  emaOf(gapped, 3, late, 0);
  assert.ok(Number.isNaN(late[3] ?? 0));
  assert.equal(late[4], 4);
  assert.equal(late[5], fast[3]);
  const lateSma: number[] = [];
  smaOf(gapped, 3, lateSma, 0);
  assert.equal(lateSma[4], 4);
});

test("RSI stays within 0 to 100 and reads 100 for steady gains", () => {
  const rising = Array.from({ length: 20 }, (_, index) => 100 + index);
  const out: number[] = [];
  rsiOf(rising, 14, out, [], [], 0);
  assert.ok(Number.isNaN(out[13] ?? 0));
  assert.equal(out[14], 100);

  const mixed = [
    44, 44.3, 44.1, 43.6, 44.3, 44.8, 45.1, 45.4, 45.8, 46.1, 45.9, 46.3, 46.3, 46.4, 46, 46.2,
    45.6,
  ];
  const values: number[] = [];
  rsiOf(mixed, 14, values, [], [], 0);
  for (const value of values.slice(14)) assert.ok(value > 0 && value < 100);
});

test("every registered indicator updates incrementally to what a full recompute gives", () => {
  const history = walk(400);
  for (const definition of defaultRegistry.indicators.values()) {
    const options = defaultOptions(definition.options);
    const context = { invalidate: () => {} };
    const live = definition.create(options as never, context);
    live.update(history, 0);
    // A tick changes the newest bar, then a new bar arrives, then it ticks again.
    const ticked = history.slice();
    const last = ticked.at(-1) as ChartBar;
    ticked[ticked.length - 1] = {
      ...last,
      close: last.close + 3,
      high: last.high + 3,
    };
    live.update(ticked, ticked.length - 2);
    const next = walk(402, 7).slice(-1)[0] as ChartBar;
    ticked.push({ ...next, time: last.time + HOUR });
    live.update(ticked, ticked.length - 2);
    ticked[ticked.length - 1] = {
      ...(ticked.at(-1) as ChartBar),
      close: next.close - 2,
    };
    live.update(ticked, ticked.length - 2);

    const fresh = definition.create(options as never, context);
    fresh.update(ticked, 0);
    assert.equal(live.plots.length, fresh.plots.length, definition.type);
    live.plots.forEach((plot, index) => {
      const other = fresh.plots[index];
      if (plot.kind === "line" || plot.kind === "histogram") {
        assert.ok(other?.kind === plot.kind);
        assert.equal(plot.values.length, ticked.length, `${definition.type} plot ${index}`);
        assertClose(plot.values, other.values, `${definition.type} plot ${index}`);
      }
    });
    // Its instances have a name, and its legend and range read without throwing.
    assert.ok(definition.label(options as never).length > 0);
    const paint = paintOf(THEME, 1, String);
    assert.ok(Array.isArray(plotsLegend(live.plots, ticked.length - 1, paint)));
    plotsRange(live.plots, 0, ticked.length - 1);
  }
});

test("plots give their range, including a histogram's base, and label their values", () => {
  const values = [Number.NaN, 2, 5, 3];
  assert.deepEqual(plotsRange([{ kind: "line", values, color: "accent" }], 0, 3), {
    min: 2,
    max: 5,
  });
  assert.deepEqual(plotsRange([{ kind: "histogram", values, color: "up" }], 0, 3), {
    min: 0,
    max: 5,
  });
  const legend = plotsLegend(
    [
      { kind: "line", label: "Fast", values, color: "accent" },
      { kind: "line", values, color: "accent+1" },
      {
        kind: "histogram",
        label: "Gap",
        values,
        color: (index) => (index > 1 ? "up" : "down"),
      },
    ],
    2,
    paintOf(THEME, 2, (value) => value.toFixed(1)),
  );
  assert.deepEqual(legend, [
    { label: "Fast", value: "5.0", color: "#C2C2C2" },
    { label: "Gap", value: "5.0", color: "up" },
  ]);
});

test("the palette wraps within the line colors and hands out free ones first", () => {
  // Colors after the accent wrap within the line colors, skipping the ink.
  assert.equal(chartColor(THEME, 5, 1), "#C1C1C1");
  assert.equal(chartColor(THEME, INK), "#FFFFFF");
  assert.equal(chartColor(THEME, INK, 1), "#C2C2C2");
  // A color of one's own stands for itself, and steps from it go to the line colors as the ink's.
  assert.equal(chartColor(THEME, "#123456", 0), "#123456");
  assert.equal(chartColor(THEME, "#123456", 1), "#C2C2C2");
  assert.equal(lineColor(5, 1), 1);
  assert.equal(lineColor(2, -1), 1);
  assert.equal(nextColor([1, 2]), 3);
  assert.equal(nextColor([INK]), 1);
  // With every line color taken, the next comes in turn.
  assert.equal(nextColor([1, 2, 3, 4, 5]), 1);
  assert.equal(nextColor([1, 2, 3, 4, 5, 1]), 2);
  assert.ok(isPaletteIndex(PALETTE.length - 1));
  assert.ok(!isPaletteIndex(PALETTE.length));
  assert.ok(!isPaletteIndex(1.5));
  assert.ok(!isPaletteIndex("1"));
});

test("stored colors are palette indices or hex colors, and picked palette colors keep their index", () => {
  assert.equal(parseChartColor(3), 3);
  assert.equal(parseChartColor("#a1b2c3"), "#A1B2C3");
  assert.equal(parseChartColor("#A1B2C380"), "#A1B2C380");
  for (const bad of ["#abc", "red", "#GGGGGG", 9, 1.5, null])
    assert.equal(parseChartColor(bad), null);
  // A pick that matches a palette color in this theme keeps following the theme.
  assert.equal(storedColor(THEME, "#c3c3c3"), 3);
  assert.equal(storedColor(THEME, "#123456"), "#123456");

  // Kept swatches start as the palette; read back, each is valid, once, within the limit.
  assert.deepEqual(defaultSettings(defaultRegistry).swatches, DEFAULT_SWATCHES);
  const swatches = parseSettings(defaultRegistry, {
    swatches: [2, "#123456", 2, "nope", "#123456", 0, 1, 3, 4, 5, "#ABCDEF"],
  }).swatches;
  assert.deepEqual(swatches, [2, "#123456", 0, 1, 3, 4, 5]);
  assert.equal(swatches.length, MAX_SWATCHES);
  assert.deepEqual(parseSettings(defaultRegistry, { swatches: [] }).swatches, []);
  assert.deepEqual(
    parseDrawings(defaultRegistry, [
      { id: "a", type: "horizontal", anchors: [{ time: 1, price: 1 }], color: "#00ff00" },
    ])[0]?.color,
    "#00FF00",
  );
});

test("a volume profile keeps every unit of volume and grows its value area from the control", () => {
  const history = walk(120);
  const profile = volumeProfile(history, 0, history.length - 1, 24);
  assert.ok(profile);
  const total = history.reduce((sum, bar) => sum + bar.volume, 0);
  const rows = profile.up.map((value, index) => value + (profile.down[index] ?? 0));
  const held = rows.reduce((sum, value) => sum + value, 0);
  assert.ok(Math.abs(held - total) < 1e-6);
  assert.equal(Math.max(...rows), rows[profile.control]);
  const area = rows.slice(profile.valueArea.from, profile.valueArea.to + 1);
  assert.ok(area.reduce((sum, value) => sum + value, 0) >= total * 0.7 - 1e-6);
  assert.ok(profile.control >= profile.valueArea.from && profile.control <= profile.valueArea.to);
});

test("time ticks name the largest boundary and keep their distance", () => {
  // Hourly bars across a month boundary, local time.
  const start = new Date(2026, 8, 29, 0, 0, 0).getTime() / 1000;
  const series = bars(
    Array.from({ length: 24 * 4 }, () => 1),
    start,
  );
  const interval = barInterval(series);
  const ticks = timeTicks({
    from: 0,
    to: series.length - 1,
    timeAt: (index) => timeOfIndex(series, index, interval),
    interval,
    barSpacing: 6,
    minGap: 80,
  });
  assert.ok(ticks.length > 3);
  for (let index = 1; index < ticks.length; index += 1) {
    const gap = ((ticks[index]?.index ?? 0) - (ticks[index - 1]?.index ?? 0)) * 6;
    assert.ok(gap >= 80, `ticks ${gap}px apart`);
  }
  // October starts 48 hours in: its tick says the month.
  const october = ticks.find((tick) => tick.index === 48);
  assert.equal(october?.weight, 3);
});

test("cached time ticks match fresh ones and read the calendar only for new bars", () => {
  const start = new Date(2026, 8, 29, 0, 0, 0).getTime() / 1000;
  const series = bars(
    Array.from({ length: 24 * 8 }, () => 1),
    start,
  );
  const interval = barInterval(series);
  let reads = 0;
  const options = (from: number, to: number) => ({
    from,
    to,
    timeAt: (index: number) => {
      reads += 1;
      return timeOfIndex(series, index, interval);
    },
    interval,
    barSpacing: 6,
    minGap: 80,
  });
  const cache = new TickCache();
  const cached = (from: number, to: number) =>
    timeTicks({ ...options(from, to), cache: { into: cache, version: 1 } });
  assert.deepEqual(cached(0, 100), timeTicks(options(0, 100)));
  // A pan of ten bars reads only the ten it brings into view.
  reads = 0;
  const panned = cached(10, 110);
  assert.ok(reads <= 11, `${reads} reads`);
  assert.deepEqual(panned, timeTicks(options(10, 110)));
  // Other bars start over.
  reads = 0;
  timeTicks({ ...options(20, 120), cache: { into: cache, version: 2 } });
  assert.ok(reads > 100);
});

test("indicator values keep four significant digits below one, and zero is never signed", () => {
  assert.equal(formatValue(1234.567), "1,234.57");
  assert.equal(formatValue(0.5), "0.5");
  assert.equal(formatValue(0.000123456), "0.0001235");
  assert.equal(formatValue(-0.0002), "-0.0002");
  assert.equal(formatValue(-0), "0");
  // Past the finest step a study pane takes, a value rounds to an unsigned zero.
  assert.equal(formatValue(-1e-12), "0");
});

test("a chart is full at the drawings it keeps", () => {
  const drawing = newDrawing(defaultRegistry.drawings.get("horizontal") ?? assert.fail(), [
    { time: 1, price: 1 },
  ]);
  assert.equal(drawingsFull(Array(MAX_DRAWINGS - 1).fill(drawing)), false);
  assert.equal(drawingsFull(Array(MAX_DRAWINGS).fill(drawing)), true);
});

test("the countdown reads minutes, hours or days", () => {
  assert.equal(countdown(65_000), "01:05");
  assert.equal(countdown(3_723_000), "1:02:03");
  assert.equal(countdown(2 * 86_400_000 + 4 * 3_600_000), "2d 4h");
  assert.equal(countdown(-5), "00:00");
});

test("every registered drawing tool hits its own anchors, and misses far from them", () => {
  const area = { width: 500, height: 400 };
  const points = [
    { x: 100, y: 100 },
    { x: 200, y: 200 },
    { x: 150, y: 120 },
  ];
  for (const tool of defaultRegistry.drawings.values()) {
    const count = tool.anchors === "path" ? 3 : tool.anchors;
    const shape = {
      points: points.slice(0, count),
      anchors: points.slice(0, count).map((point) => ({ time: point.x, price: point.y })),
      options: defaultOptions(tool.options),
    };
    assert.ok(
      tool.hit(shape as never, points[0] as never, 6, area),
      `${tool.type} hits its anchor`,
    );
    assert.ok(!tool.hit(shape as never, { x: 480, y: 390 }, 6, area), `${tool.type} misses`);
  }
});

test("drawing tools hit what they draw", () => {
  const trend = defaultRegistry.drawings.get("trend");
  const rectangle = defaultRegistry.drawings.get("rectangle");
  const fibonacci = defaultRegistry.drawings.get("fibonacci");
  assert.ok(trend && rectangle && fibonacci);
  const area = { width: 500, height: 500 };
  const shape = (points: { x: number; y: number }[], options: Record<string, unknown>) =>
    ({ points, anchors: [], options }) as never;
  const a = { x: 0, y: 0 };
  const b = { x: 100, y: 100 };
  assert.ok(trend.hit(shape([a, b], {}), { x: 50, y: 52 }, 6, area));
  assert.ok(!trend.hit(shape([a, b], {}), { x: 50, y: 70 }, 6, area));
  // Extended right, the line carries on past its second anchor.
  assert.ok(!trend.hit(shape([a, b], {}), { x: 300, y: 300 }, 6, area));
  assert.ok(trend.hit(shape([a, b], { extendRight: true }), { x: 300, y: 300 }, 6, area));
  assert.ok(rectangle.hit(shape([a, b], { fill: true }), { x: 50, y: 50 }, 6, area));
  // An empty rectangle is held by its edges.
  assert.ok(!rectangle.hit(shape([a, b], { fill: false }), { x: 50, y: 50 }, 6, area));
  assert.ok(rectangle.hit(shape([a, b], { fill: false }), { x: 99, y: 50 }, 6, area));
  // The 0.5 level sits halfway between the anchors.
  assert.ok(fibonacci.hit(shape([a, b], {}), { x: 20, y: 50 }, 3, area));
  assert.equal(fibonacciLevels(200, 100)[0], 100);
  assert.equal(fibonacciLevels(200, 100)[3], 150);
  assert.equal(FIBONACCI_LEVELS.length, 7);
  // A ray runs to beyond the plot in the direction of time, whichever anchor is first.
  const [start, end] = extend(b, a, false, true, area);
  assert.deepEqual(start, a);
  assert.ok(end.x > 500 && end.y > 500);
});

test("freehand strokes simplify without losing their corners", () => {
  const points = [
    ...Array.from({ length: 50 }, (_, index) => ({ x: index, y: 0 })),
    ...Array.from({ length: 50 }, (_, index) => ({ x: 49, y: index + 1 })),
  ];
  const kept = simplify(points, 0.75);
  assert.deepEqual(kept, [
    { x: 0, y: 0 },
    { x: 49, y: 0 },
    { x: 49, y: 50 },
  ]);
});

test("a winding stroke past the point limit is drawn coarser, keeping both ends", () => {
  // A zigzag no tolerance under its height simplifies: every point is a corner.
  const points = Array.from({ length: 1000 }, (_, index) => ({ x: index, y: (index % 2) * 4 }));
  assert.equal(simplify(points, 0.75).length, 1000);
  const kept = simplify(points, 0.75, 600);
  assert.ok(kept.length <= 600);
  assert.deepEqual(kept[0], points[0]);
  assert.deepEqual(kept.at(-1), points.at(-1));
});

test("options are clamped, stepped and filled with defaults", () => {
  const schema = {
    length: {
      kind: "number",
      label: "Length",
      default: 14,
      min: 1,
      max: 100,
      step: 1,
    },
    deviations: {
      kind: "number",
      label: "Deviations",
      default: 2,
      min: 0.1,
      max: 5,
      step: 0.1,
    },
    source: {
      kind: "choice",
      label: "Source",
      default: "close",
      choices: [
        { value: "close", label: "Close" },
        { value: "open", label: "Open" },
      ],
    },
    fill: { kind: "toggle", label: "Fill", default: true },
  } as const;
  assert.deepEqual(
    parseOptions(schema, {
      length: 250.4,
      deviations: 0.30000000000000004,
      source: "x",
      fill: 1,
      extra: 3,
    }),
    { length: 100, deviations: 0.3, source: "close", fill: true },
  );
  assert.deepEqual(parseOptions(schema, "nope"), defaultOptions(schema));
  assert.equal(parseOptions(schema, { length: 7.6 }).length, 8);
});

test("price sources read their bar price and name a choice for each", () => {
  const bar = { time: 0, open: 1, high: 4, low: 0, close: 3, volume: 0 };
  assert.equal(priceOf("hl2")(bar), 2);
  assert.equal(priceOf("ohlc4")(bar), 2);
  const option = sourceOption();
  assert.deepEqual(
    option.choices.map((choice) => choice.value),
    Object.keys(PRICE_SOURCES),
  );
  assert.equal(parseOptions({ source: option }, { source: "hlc3" }).source, "hlc3");
});

test("every registered plugin is named, and its option defaults are valid for their specs", () => {
  const plugins = [
    ...defaultRegistry.series.values(),
    ...defaultRegistry.indicators.values(),
    ...defaultRegistry.drawings.values(),
  ];
  for (const plugin of plugins) {
    assert.ok(plugin.name.length > 0, `${plugin.type} has a name`);
    if (!("options" in plugin)) continue;
    const defaults = defaultOptions(plugin.options);
    assert.deepEqual(parseOptions(plugin.options, defaults), defaults, `${plugin.type} defaults`);
  }
});

test("registries hold unique types and take plugins of a caller's own", () => {
  const custom = defineIndicator({
    type: "custom-close",
    name: "Close",
    icon: ChartAverageIcon,
    category: "Custom",
    description: "The close, as a line.",
    placement: "overlay",
    options: {
      offset: {
        kind: "number",
        label: "Offset",
        default: 0,
        min: -10,
        max: 10,
        step: 1,
      },
    },
    label: (options) => `Close ${options.offset}`,
    create: (options) => {
      const values: number[] = [];
      return {
        update: (bars, from) => {
          values.length = bars.length;
          for (let index = from; index < bars.length; index += 1) {
            values[index] = (bars[index]?.close ?? 0) + options.offset;
          }
        },
        plots: [{ kind: "line", label: "Close", values, color: "accent" }],
      };
    },
  });
  const extended = extendRegistry(defaultRegistry, { indicators: [custom] });
  assert.equal([...extended.indicators.keys()].at(-1), "custom-close");
  assert.ok(!defaultRegistry.indicators.has("custom-close"));
  assert.throws(() => extendRegistry(extended, { indicators: [custom] }), /already has/);
  const cursor = {
    ...(defaultRegistry.drawings.get("trend") as never as object),
    type: "cursor",
  };
  assert.throws(() => createRegistry({ drawings: [cursor as never] }), /reserved/);
  // A default indicator's id is its type, so no plugin may take the price pane's key.
  assert.throws(
    () => extendRegistry(defaultRegistry, { indicators: [{ ...custom, type: PRICE_PANE }] }),
    /reserved/,
  );

  // Settings keep a plugin only where the registry offers it.
  const stored = {
    indicators: [{ id: "a", type: "custom-close", options: { offset: 99 } }],
  };
  assert.deepEqual(parseSettings(extended, stored).indicators, [
    { id: "a", type: "custom-close", options: { offset: 10 }, color: 1 },
  ]);
  assert.deepEqual(parseSettings(defaultRegistry, stored).indicators, []);
});

test("stored settings keep known indicators with valid options, colors and unique ids", () => {
  const registry = defaultRegistry;
  const settings = parseSettings(registry, {
    series: "line",
    magnet: true,
    indicators: [
      {
        id: "sma-a",
        type: "sma",
        options: { length: 200, source: "hl2" },
        color: 3,
      },
      { id: "sma-b", type: "sma", options: { length: -4 }, color: 99 },
      { id: "sma-a", type: "ema", options: {} },
      { id: "x", type: "laser" },
      { id: PRICE_PANE, type: "rsi" },
      { id: "", type: "rsi" },
      { id: "r", type: "rsi", hidden: true },
      "rsi",
    ],
  });
  assert.equal(settings.series, "line");
  assert.equal(settings.magnet, true);
  assert.deepEqual(
    settings.indicators.map(({ id, type, color, hidden }) => ({
      id,
      type,
      color,
      hidden,
    })),
    [
      { id: "sma-a", type: "sma", color: 3, hidden: undefined },
      { id: "sma-b", type: "sma", color: 1, hidden: undefined },
      { id: "r", type: "rsi", color: 2, hidden: true },
    ],
  );
  assert.deepEqual(settings.indicators[0]?.options, {
    length: 200,
    source: "hl2",
  });
  assert.deepEqual(settings.indicators[1]?.options, {
    length: 1,
    source: "close",
  });
  assert.deepEqual(parseSettings(registry, { series: "3d" }), defaultSettings(registry));
  // Volume starts on every chart, in the ink: it is drawn in up and down, not a line color.
  assert.deepEqual(
    defaultSettings(registry).indicators.map(({ id, color }) => ({
      id,
      color,
    })),
    [{ id: "volume", color: INK }],
  );

  // The same kind can be added again; each new one takes a free color, within the limit.
  let configs = defaultSettings(registry).indicators;
  for (let count = 0; count < MAX_INDICATORS + 2; count += 1) {
    const config = newIndicator(registry, "sma", configs);
    assert.ok(config);
    configs = [...configs, config];
  }
  assert.equal(new Set(configs.map((config) => config.id)).size, configs.length);
  assert.deepEqual(
    configs.slice(1, 6).map((config) => config.color),
    [1, 2, 3, 4, 5],
  );
  assert.equal(parseSettings(registry, { indicators: configs }).indicators.length, MAX_INDICATORS);
  assert.equal(newIndicator(registry, "laser", configs), null);
});

test("stored drawings keep known tools with the anchors each needs", () => {
  const point = (time: number) => ({ time, price: time * 2 });
  const drawings = parseDrawings(defaultRegistry, [
    {
      id: "a",
      type: "trend",
      anchors: [point(1), point(3)],
      options: { extendRight: true },
    },
    { id: "b", type: "trend", anchors: [point(1)] },
    { id: "c", type: "laser", anchors: [point(1)] },
    { id: "d", type: "horizontal", anchors: [{ time: 1, price: Number.NaN }] },
    {
      id: "e",
      type: "pencil",
      anchors: [point(1), "x"],
      color: 4,
      hidden: true,
    },
    {
      id: "f",
      type: "channel",
      anchors: [point(1), point(2), point(3)],
      color: 2.5,
    },
    { id: "g", type: "channel", anchors: [point(1), point(2)] },
    { id: "a", type: "horizontal", anchors: [point(1)] },
    null,
  ]);
  assert.deepEqual(
    drawings.map((drawing) => [drawing.id, drawing.color]),
    [
      ["a", 0],
      ["e", 4],
      ["f", 0],
    ],
  );
  assert.deepEqual(drawings[0]?.options, {
    extendLeft: false,
    extendRight: true,
  });
  assert.deepEqual(drawings[1]?.options, { thickness: 2 });
  assert.deepEqual(
    drawings.map((drawing) => drawing.hidden),
    [undefined, true, undefined],
  );
  assert.deepEqual(parseDrawings(defaultRegistry, "nope"), []);

  const stored = parseStoredChart(
    JSON.stringify({
      settings: { series: "line" },
      drawings: {
        "BTC-PERP": [{ id: "a", type: "horizontal", anchors: [point(1)] }],
        "ETH-PERP": 4,
      },
    }),
  );
  assert.equal(stored.settings.series, "line");
  assert.deepEqual(Object.keys(stored.drawings), ["BTC-PERP"]);
  // A key that is not an instrument is dropped with its drawings.
  const odd = parseStoredChart(
    JSON.stringify({
      drawings: { "not a market": [{ id: "a", type: "horizontal", anchors: [point(1)] }] },
    }),
  );
  assert.deepEqual(odd.drawings, {});
  assert.deepEqual(parseStoredChart("{not json").drawings, {});
});

test("stored drawings past the limit keep the newest, as the chart does", () => {
  const drawings = Array.from({ length: MAX_DRAWINGS + 5 }, (_, index) => ({
    id: `d${index}`,
    type: "horizontal",
    anchors: [{ time: index, price: 1 }],
  }));
  const parsed = parseDrawings(defaultRegistry, drawings);
  assert.equal(parsed.length, MAX_DRAWINGS);
  assert.equal(parsed[0]?.id, "d5");
  assert.equal(parsed.at(-1)?.id, `d${MAX_DRAWINGS + 4}`);
});

test("a change to an indicator or drawing checks its options and stores no shown flag", () => {
  const rectangle = defaultRegistry.drawings.get("rectangle");
  assert.ok(rectangle);
  const [drawing] = parseDrawings(defaultRegistry, [
    {
      id: "r",
      type: "rectangle",
      anchors: [
        { time: 1, price: 1 },
        { time: 2, price: 2 },
      ],
    },
  ]);
  assert.ok(drawing);
  const hidden = changeItem(drawing, { hidden: true, color: "#12AB34" }, rectangle.options);
  assert.equal(hidden.hidden, true);
  assert.equal(hidden.color, "#12AB34");
  // Unknown and malformed options give way to the schema.
  const changed = changeItem(hidden, { options: { fill: "yes", extra: 1 } }, rectangle.options);
  assert.deepEqual(changed.options, { fill: true });
  assert.equal(changed.hidden, true);
  const shown = changeItem(changed, { hidden: false }, rectangle.options);
  assert.ok(!("hidden" in shown));
  assert.deepEqual(shown.anchors, drawing.anchors);
  assert.ok(!("hidden" in withHidden(drawing, false)));
  assert.equal(drawing.hidden, undefined, "the original is left as it was");
});

test("stored drawings keep the markets changed last, within the limit", () => {
  const [drawing] = parseDrawings(defaultRegistry, [
    { id: "h", type: "horizontal", anchors: [{ time: 1, price: 1 }] },
  ]);
  assert.ok(drawing);
  let drawings = {};
  for (let index = 0; index < MAX_MARKETS; index += 1) {
    drawings = withMarketDrawings(drawings, `M${index}-PERP`, [drawing]);
  }
  // A change moves its market last; one past the limit drops the market changed longest ago.
  drawings = withMarketDrawings(drawings, "M0-PERP", [drawing]);
  drawings = withMarketDrawings(drawings, "NEW-PERP", [drawing]);
  const markets = Object.keys(drawings);
  assert.equal(markets.length, MAX_MARKETS);
  assert.deepEqual(markets.slice(0, 1), ["M2-PERP"]);
  assert.deepEqual(markets.slice(-2), ["M0-PERP", "NEW-PERP"]);
  // No drawings left keeps the very empty list the chart reported, so its undo history holds;
  // storage leaves the market out, and the next change elsewhere drops it.
  const none: Drawing[] = [];
  const cleared = withMarketDrawings(drawings, "NEW-PERP", none);
  assert.equal(cleared["NEW-PERP"], none);
  assert.ok(
    !(
      "NEW-PERP" in
      storedChart({ settings: defaultSettings(defaultRegistry), drawings: cleared }).drawings
    ),
  );
  assert.ok(!("NEW-PERP" in withMarketDrawings(cleared, "M0-PERP", [drawing])));
});

test("another tab's save is taken in keeping what did not change, so undo history holds", () => {
  const tool = defaultRegistry.drawings.get("horizontal");
  assert.ok(tool);
  // Drawn here (keys in the order a new drawing has), then read back by the other tab.
  const drawn = [newDrawing(tool, [{ time: 1, price: 1 }])];
  const none: Drawing[] = [];
  const current: StoredChart = {
    settings: defaultSettings(defaultRegistry),
    drawings: { "BTC-PERP": drawn, "ETH-PERP": none },
  };
  const echo = parseStoredChart(JSON.stringify(storedChart(current)));
  assert.equal(adoptStored(current, echo), current, "the same content changes nothing");
  // The other tab turned the magnet on: new settings, the very same drawings and empty list.
  const magnet = adoptStored(current, {
    ...echo,
    settings: { ...echo.settings, magnet: true },
  });
  assert.notEqual(magnet, current);
  assert.equal(magnet.settings.magnet, true);
  assert.equal(magnet.drawings["BTC-PERP"], drawn);
  assert.equal(magnet.drawings["ETH-PERP"], none);
  // It drew on SOL and removed BTC's: those are taken in.
  const other = parseDrawings(defaultRegistry, [
    { id: "s", type: "horizontal", anchors: [{ time: 2, price: 2 }] },
  ]);
  const moved = adoptStored(current, { ...echo, drawings: { "SOL-PERP": other } });
  assert.equal(moved.drawings["SOL-PERP"], other);
  assert.ok(!("BTC-PERP" in moved.drawings));
});

test("a zoom keeps its bar where it was: the right edge it sets puts that bar back at its x", () => {
  const width = 800;
  for (const [index, right, from, to] of [
    [990, 1006, 8, 10],
    [512.4, 530, 3.5, 2],
    [10, 40, 80, 0.5],
  ] as const) {
    const x = xOfIndex(index, right, width, from);
    const next = rightFor(index, x, width, to);
    assert.ok(Math.abs(xOfIndex(index, next, width, to) - x) < 1e-9);
    assert.ok(Math.abs(indexOfX(x, next, width, to) - index) < 1e-9);
  }
});

test("a live bar replaces the newest on the same time, appends when newer, and older ones are ignored", () => {
  const list = bars([1, 2]);
  const [first, second] = list;
  assert.ok(first && second);
  assert.equal(upsertBar(list, { ...second, close: 5 }), "replaced");
  assert.equal(list.at(-1)?.close, 5);
  assert.equal(upsertBar(list, { ...second, time: second.time + HOUR }), "appended");
  assert.equal(list.length, 3);
  assert.equal(upsertBar(list, first), null);
  assert.equal(list.length, 3);
  assert.equal(upsertBar([], first), "appended");
});

test("streams reconnect quickly after a normal end, then back off to half a minute", () => {
  for (let run = 0; run < 50; run += 1) {
    const quick = reconnectDelay(0);
    assert.ok(quick >= 200 && quick <= 300);
    const second = reconnectDelay(2);
    assert.ok(second >= 1600 && second <= 2400);
    assert.ok(reconnectDelay(20) <= 36_000);
  }
});

test("the toolbox groups drawing tools by category, and remembers each one's pick", () => {
  assert.deepEqual(
    drawingCategories(defaultRegistry).map(({ name, tools }) => [
      name,
      tools.map((tool) => tool.type),
    ]),
    [
      ["Lines", ["trend", "horizontal", "channel"]],
      ["Fibonacci", ["fibonacci"]],
      ["Shapes", ["rectangle"]],
      ["Freehand", ["pencil"]],
    ],
  );
  // A pick is kept only for a known tool in the category it names.
  const settings = parseSettings(defaultRegistry, {
    categoryTools: {
      Lines: "horizontal",
      Shapes: "trend",
      Fibonacci: "laser",
      Other: "pencil",
    },
  });
  assert.deepEqual(settings.categoryTools, { Lines: "horizontal" });
  assert.deepEqual(parseSettings(defaultRegistry, { categoryTools: "Lines" }).categoryTools, {});
});

test("only the newly revealed candle grows its body and wick from the open", () => {
  const heights: number[] = [];
  class Path {
    rect(_x: number, _y: number, _w: number, h: number) {
      heights.push(h);
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "Path2D");
  Object.defineProperty(globalThis, "Path2D", { configurable: true, value: Path });
  try {
    const bar = { time: 60, open: 100, high: 120, low: 90, close: 110, volume: 50 };
    const frame: Frame = {
      bars: [bar, { ...bar, time: 120, close: 90 }],
      from: 0,
      to: 1,
      lastClose: 90,
      barSpacing: 12,
      dpr: 1,
      x: (i) => i * 12,
      y: (price) => 200 - price,
      width: 200,
      height: 200,
      top: 0,
      theme: {} as ChartTheme,
      ctx: {
        save() {},
        setTransform() {},
        fill() {},
        restore() {},
      } as unknown as CanvasRenderingContext2D,
    };
    for (const [progress, wick, body] of [
      [0, 1, 1],
      [0.5, 15, 5],
      [1, 30, 10],
    ] as const) {
      heights.length = 0;
      candles.draw({ ...frame, candleReveal: progress });
      assert.deepEqual(heights, [30, 10, wick, body]);
    }
    assert.equal(frame.bars[1]?.close, 90);
  } finally {
    if (original) Object.defineProperty(globalThis, "Path2D", original);
    else Reflect.deleteProperty(globalThis, "Path2D");
  }
});
