// What a chart starts with, how new indicators and drawings are made, and how settings and
// drawings from outside the chart (storage, another device, a shared link) are read: they are
// untrusted, so only what the registry knows and what is well formed is kept, within the limits.
import { isRecord } from "@/lib/records";
import { isFiniteNumber } from "@/lib/scale";
import type { DrawingTool } from "./drawings/drawing-tool";
import type { IndicatorDefinition } from "./indicators/indicator";
import { defaultOptions, type OptionsSchema, parseOptions } from "./options";
import {
  type ChartColor,
  DEFAULT_SWATCHES,
  INK,
  MAX_SWATCHES,
  nextColor,
  parseChartColor,
} from "./palette";
import type { Plugin } from "./plugin";
import { type ChartRegistry, defaultSeries } from "./registry";
import {
  type Anchor,
  type ChartItem,
  type ChartItemChange,
  type ChartSettings,
  type Drawing,
  type IndicatorConfig,
  PRICE_PANE,
} from "./types";

/** The most indicators on one chart, drawings per chart and points per freehand stroke. */
export const MAX_INDICATORS = 12;
export const MAX_DRAWINGS = 200;
export const MAX_PATH_POINTS = 600;
const MAX_ID = 64;

/**
 * Whether a chart holds as many drawings as it keeps. No tool makes another then, as Add indicator
 * does nothing past its limit, rather than dropping the oldest drawing for a new one.
 */
export function drawingsFull(drawings: readonly Drawing[]): boolean {
  return drawings.length >= MAX_DRAWINGS;
}

let counter = 0;
/** An id unique on this chart, for a new drawing or indicator. */
export function newId(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}`;
}

/** A stored id, which never takes the price pane's key. */
const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID && value !== PRICE_PANE;

/** The color a new instance of `definition` takes beside `existing`: a free line color, if any. */
function colorFor(definition: IndicatorDefinition, existing: readonly IndicatorConfig[]) {
  if (definition.accent === false) return INK;
  return nextColor(existing.map((config) => config.color));
}

/** An instance of `definition` with its default options and a free color. */
function indicatorOf(
  definition: IndicatorDefinition,
  id: string,
  existing: readonly IndicatorConfig[],
): IndicatorConfig {
  return {
    id,
    type: definition.type,
    options: defaultOptions(definition.options),
    color: colorFor(definition, existing),
  };
}

/** A new instance of the indicator `type`, with its default options and a free color. */
export function newIndicator(
  registry: ChartRegistry,
  type: string,
  existing: readonly IndicatorConfig[],
): IndicatorConfig | null {
  const definition = registry.indicators.get(type);
  return definition ? indicatorOf(definition, newId(type), existing) : null;
}

/** A new drawing with `tool` at `anchors`, with its default options, in the ink. */
export function newDrawing(tool: DrawingTool, anchors: Anchor[]): Drawing {
  return {
    id: newId("drawing"),
    type: tool.type,
    anchors,
    options: defaultOptions(tool.options),
    color: INK,
  };
}

/** `item` hidden, or shown without a flag, as stored. */
export function withHidden<Item extends ChartItem>(item: Item, hidden: boolean): Item {
  const next = { ...item };
  if (hidden) next.hidden = true;
  else delete next.hidden;
  return next;
}

/** `item` with `change` applied, its options checked against its plugin's `schema`. */
export function changeItem<Item extends ChartItem>(
  item: Item,
  change: ChartItemChange,
  schema: OptionsSchema,
): Item {
  return withHidden(
    {
      ...item,
      options: change.options
        ? parseOptions(schema, { ...item.options, ...change.options })
        : item.options,
      color: change.color ?? item.color,
    },
    change.hidden ?? item.hidden === true,
  );
}

/** The settings a chart starts with: the registry's first view and its `byDefault` indicators. */
export function defaultSettings(registry: ChartRegistry): ChartSettings {
  const indicators: IndicatorConfig[] = [];
  for (const definition of registry.indicators.values()) {
    // The type is the id, so the defaults are the same on the server and in the browser.
    if (definition.byDefault) indicators.push(indicatorOf(definition, definition.type, indicators));
  }
  return {
    series: defaultSeries(registry),
    indicators,
    magnet: false,
    categoryTools: {},
    swatches: DEFAULT_SWATCHES,
  };
}

/**
 * What every stored item holds, read back against its plugin: a valid id not in `ids` (which it
 * joins), the plugin's options, a color (`defaultColor` when none is valid) and the hidden flag.
 */
function parseItem(
  item: Record<string, unknown>,
  plugin: Plugin & { options: OptionsSchema },
  ids: Set<string>,
  defaultColor: () => ChartColor,
): ChartItem | null {
  if (!isId(item.id) || ids.has(item.id)) return null;
  ids.add(item.id);
  return withHidden(
    {
      id: item.id,
      type: plugin.type,
      options: parseOptions(plugin.options, item.options),
      color: parseChartColor(item.color) ?? defaultColor(),
    },
    item.hidden === true,
  );
}

function parseIndicators(registry: ChartRegistry, input: readonly unknown[]): IndicatorConfig[] {
  const configs: IndicatorConfig[] = [];
  const ids = new Set<string>();
  for (const item of input) {
    if (configs.length >= MAX_INDICATORS) break;
    if (!isRecord(item)) continue;
    const definition = typeof item.type === "string" && registry.indicators.get(item.type);
    const config =
      definition && parseItem(item, definition, ids, () => colorFor(definition, configs));
    if (config) configs.push(config);
  }
  return configs;
}

/** Settings read back: unknown views, indicators and tools give way to the defaults. */
export function parseSettings(registry: ChartRegistry, input: unknown): ChartSettings {
  const defaults = defaultSettings(registry);
  if (!isRecord(input)) return defaults;
  const { series, indicators, magnet, categoryTools, swatches } = input;
  return {
    series: typeof series === "string" && registry.series.has(series) ? series : defaults.series,
    indicators: Array.isArray(indicators)
      ? parseIndicators(registry, indicators)
      : defaults.indicators,
    magnet: typeof magnet === "boolean" ? magnet : defaults.magnet,
    categoryTools: parseCategoryTools(registry, categoryTools),
    swatches: Array.isArray(swatches) ? parseSwatches(swatches) : defaults.swatches,
  };
}

/** Kept colors read back: the valid ones, each once, within the limit. */
export function parseSwatches(input: readonly unknown[]): ChartColor[] {
  const swatches: ChartColor[] = [];
  for (const item of input) {
    const color = parseChartColor(item);
    if (color !== null && !swatches.includes(color)) swatches.push(color);
    if (swatches.length >= MAX_SWATCHES) break;
  }
  return swatches;
}

/** Each category's tool, kept only where the tool is known and still in that category. */
function parseCategoryTools(registry: ChartRegistry, input: unknown): Record<string, string> {
  const tools: Record<string, string> = {};
  if (!isRecord(input)) return tools;
  for (const [category, type] of Object.entries(input)) {
    const tool = typeof type === "string" && registry.drawings.get(type);
    if (tool && tool.category === category) tools[category] = tool.type;
  }
  return tools;
}

/** Drawings read back: the well formed ones of known tools, with the anchors each tool needs. */
export function parseDrawings(registry: ChartRegistry, input: unknown): Drawing[] {
  if (!Array.isArray(input)) return [];
  const drawings: Drawing[] = [];
  const ids = new Set<string>();
  // The newest, when more were stored than a chart keeps.
  for (const item of input.slice(-MAX_DRAWINGS)) {
    if (!isRecord(item)) continue;
    const tool = typeof item.type === "string" && registry.drawings.get(item.type);
    const anchors = tool && parseAnchors(tool, item.anchors);
    const drawing = anchors && parseItem(item, tool, ids, () => INK);
    if (drawing) drawings.push({ ...drawing, anchors });
  }
  return drawings;
}

/** The well formed anchors in `input`, or null when they are not the ones `tool` needs. */
function parseAnchors(tool: DrawingTool, input: unknown): Anchor[] | null {
  if (!Array.isArray(input)) return null;
  const anchors: Anchor[] = [];
  for (const anchor of input.slice(0, MAX_PATH_POINTS)) {
    if (!isRecord(anchor)) continue;
    const { time, price } = anchor;
    if (isFiniteNumber(time) && isFiniteNumber(price)) anchors.push({ time, price });
  }
  const complete = tool.anchors === "path" ? anchors.length > 0 : anchors.length === tool.anchors;
  return complete ? anchors : null;
}
