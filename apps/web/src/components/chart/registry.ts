// Which series views, indicators and drawing tools a chart offers. The chart reads everything it
// knows about a plugin from here: the controls list them, the engine draws them and stored
// settings and drawings are checked against them. Dexera's own are `defaultRegistry`; a caller
// adds its own, such as indicators from a strategy, with `extendRegistry`.
import { BUILT_IN_DRAWING_TOOLS } from "./drawings/built-in";
import type { DrawingTool } from "./drawings/drawing-tool";
import { BUILT_IN_INDICATORS } from "./indicators/built-in";
import type { IndicatorDefinition } from "./indicators/indicator";
import type { Plugin } from "./plugin";
import { BUILT_IN_SERIES } from "./series/built-in";
import type { SeriesDefinition } from "./series/series";
import { CURSOR, PRICE_PANE } from "./types";

export type ChartRegistry = {
  /** In the order the controls list them; the first view is the default. */
  readonly series: ReadonlyMap<string, SeriesDefinition>;
  readonly indicators: ReadonlyMap<string, IndicatorDefinition>;
  readonly drawings: ReadonlyMap<string, DrawingTool>;
};

export type RegistryEntries = {
  readonly [Kind in keyof ChartRegistry]?: readonly PluginOf<Kind>[];
};

type PluginOf<Kind extends keyof ChartRegistry> =
  ChartRegistry[Kind] extends ReadonlyMap<string, infer Entry> ? Entry : never;

/**
 * Types no plugin may take: the cursor shares the toolbox with the drawing tools, and a default
 * indicator's id, its type, must not be the price pane's key.
 */
const RESERVED: ReadonlySet<string> = new Set([CURSOR, PRICE_PANE]);

function byType<Entry extends Plugin>(
  kind: string,
  base: ReadonlyMap<string, Entry>,
  entries: readonly Entry[] = [],
): ReadonlyMap<string, Entry> {
  const map = new Map(base);
  for (const entry of entries) {
    if (RESERVED.has(entry.type)) {
      throw new Error(`"${entry.type}" is reserved and cannot name a ${kind}.`);
    }
    // Types are stored with settings and drawings; two plugins sharing one would swap silently.
    if (map.has(entry.type)) {
      throw new Error(`The chart already has a ${kind} of type "${entry.type}".`);
    }
    map.set(entry.type, entry);
  }
  return map;
}

/** A registry with `entries` after those of `base`. Types must be unique within each kind. */
export function extendRegistry(base: ChartRegistry, entries: RegistryEntries): ChartRegistry {
  return {
    series: byType("series view", base.series, entries.series),
    indicators: byType("indicator", base.indicators, entries.indicators),
    drawings: byType("drawing tool", base.drawings, entries.drawings),
  };
}

const EMPTY: ChartRegistry = {
  series: new Map(),
  indicators: new Map(),
  drawings: new Map(),
};

export function createRegistry(entries: RegistryEntries): ChartRegistry {
  return extendRegistry(EMPTY, entries);
}

export type DrawingCategory = {
  name: string;
  tools: readonly [DrawingTool, ...DrawingTool[]];
};

/** The registry's drawing tools by category, each category where its first tool is listed. */
export function drawingCategories(registry: ChartRegistry): DrawingCategory[] {
  const categories = new Map<string, [DrawingTool, ...DrawingTool[]]>();
  for (const tool of registry.drawings.values()) {
    const tools = categories.get(tool.category);
    if (tools) tools.push(tool);
    else categories.set(tool.category, [tool]);
  }
  return [...categories].map(([name, tools]) => ({ name, tools }));
}

/** The series view a chart starts with: the registry's first, or none when it has no views. */
export function defaultSeries(registry: ChartRegistry): string {
  return registry.series.keys().next().value ?? "";
}

/** Dexera's own views, indicators and drawing tools. */
export const defaultRegistry = createRegistry({
  series: BUILT_IN_SERIES,
  indicators: BUILT_IN_INDICATORS,
  drawings: BUILT_IN_DRAWING_TOOLS,
});
