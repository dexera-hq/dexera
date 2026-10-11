// The indicator plugin contract. A definition describes a kind of indicator (its name, options and
// where it sits); `create` makes a study for one set of options. Studies compute incrementally and
// describe what to draw as plots, so the chart renders, scales and labels them; a `draw` hook
// covers what plots cannot say, such as a volume profile.
import type { Frame } from "../frame";
import type { Range } from "../math";
import type { OptionsSchema, OptionValues } from "../options";
import type { LegendValue, Paint, Plot } from "../plots";
import type { Plugin } from "../plugin";
import type { ChartBar } from "../types";

/**
 * Where an indicator draws: over the price on its scale (`overlay`), along the bottom of the
 * price pane on a scale of its own (`strip`, such as volume), or in a pane of its own below the
 * price (`pane`, such as RSI).
 */
export type Placement = "overlay" | "strip" | "pane";

/** The picker's groups Dexera's own indicators use; a plugin may name another. */
export const INDICATOR_CATEGORIES = {
  trend: "Trend",
  momentum: "Momentum",
  volatility: "Volatility",
  volume: "Volume",
} as const;

type BuiltInCategory = (typeof INDICATOR_CATEGORIES)[keyof typeof INDICATOR_CATEGORIES];

export type IndicatorDefinition<Schema extends OptionsSchema = OptionsSchema> = Plugin & {
  /** The picker's group, such as "Trend" or "Momentum". */
  category: BuiltInCategory | (string & {});
  description: string;
  /** Other words the picker's search matches, such as "MA" or "BB". */
  keywords?: readonly string[];
  placement: Placement;
  /**
   * Whether an instance has a color of its own, which its plots name `accent`. False for
   * one drawn only in fixed colors, such as volume in up and down; true when not given.
   */
  accent?: boolean;
  /** On every new chart, such as volume. */
  byDefault?: boolean;
  options: Schema;
  /** The instance's short name in the legend, from its options, such as "SMA 20". */
  label: (options: OptionValues<Schema>) => string;
  create: (options: OptionValues<Schema>, context: StudyContext) => Study;
};

export type StudyContext = {
  /**
   * Asks the chart to redraw. A study whose values arrive later, from a worker or the network,
   * calls it when they land; a study computed in `update` never needs it.
   */
  invalidate: () => void;
};

/** One indicator on one chart, computing as bars arrive. */
export type Study = {
  /**
   * Recomputes from bar `from` onward and keeps earlier values. New history passes 0; a live
   * tick passes the second newest bar, so a new bar and a changed one both recompute.
   */
  update: (bars: readonly ChartBar[], from: number) => void;
  /** What to draw, in order. The arrays they read are filled in place by `update`. */
  plots: readonly Plot[];
  /** The scale of a strip or pane indicator. Overlays share the price scale. */
  scale?: {
    /** A scale that does not follow the data, such as RSI's 0 to 100. */
    range?: Range;
    /** Values labelled on the axis in place of evenly stepped ones, such as RSI's 30 and 70. */
    ticks?: readonly number[];
    format?: (value: number) => string;
  };
  /** The values shown for bars `from` to `to`; the plots' values when not given. */
  range?: (from: number, to: number) => Range | null;
  /** Values in the legend at bar `index`; the labelled plots' values when not given. */
  legend?: (index: number, paint: Paint) => LegendValue[];
  /** Painting after the plots, for what plots cannot describe. */
  draw?: (frame: Frame, paint: Paint) => void;
  /** Releases what the study holds, such as a worker. */
  dispose?: () => void;
};

/**
 * Types a definition by its options schema, so `label` and `create` read typed options, and
 * returns it as a plain definition the registry can hold beside others.
 */
export function defineIndicator<const Schema extends OptionsSchema>(
  definition: IndicatorDefinition<Schema>,
): IndicatorDefinition {
  // Options typed per indicator vary with the schema, so TypeScript cannot widen them on its own.
  return definition as unknown as IndicatorDefinition;
}
