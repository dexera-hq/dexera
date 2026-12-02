// The chart's data model: what callers pass in and what they keep. Series views, indicators and
// drawing tools are plugins named by a string `type`; the registry (`registry.ts`) says which exist.
import type { Options } from "./options";
import type { ChartColor } from "./palette";

/**
 * One candle. `time` is the open time in Unix seconds. This type is the chart's data contract:
 * callers convert their own records to it.
 */
export type ChartBar = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

/** One value per bar, NaN where there is none, such as an indicator's line. */
export type Values = readonly number[];

/**
 * What an indicator and a drawing on the chart share: one instance of a plugin, with its options,
 * color and visibility.
 */
export type ChartItem = {
  /** Unique on the chart, so the same plugin can be used twice (SMA 20 and SMA 200). */
  id: string;
  /** The plugin's `type` in the registry. */
  type: string;
  options: Options;
  color: ChartColor;
  /**
   * Kept but not drawn (nor, for a drawing, in reach of the pointer) until shown again. Set only
   * when hidden, so a shown item stores no flag.
   */
  hidden?: true;
};

/** What the person can change on an indicator or a drawing once it is on the chart. */
export type ChartItemChange = {
  options?: Options;
  color?: ChartColor;
  hidden?: boolean;
};

/** One indicator on the chart: which kind, with what options, in what color. */
export type IndicatorConfig = ChartItem;

/**
 * A point on the chart in data terms, so drawings stay on their candles through scrolling,
 * zooming, history loads and interval changes. `time` is Unix seconds and may fall between
 * candles or past the newest one.
 */
export type Anchor = { time: number; price: number };

/** One drawing on the chart: a drawing tool's instance placed at its anchors. */
export type Drawing = ChartItem & { anchors: Anchor[] };

/**
 * The price pane's key, where indicator panes are keyed by the indicator's id: no indicator may
 * take it as its id, nor any plugin as its type (a default indicator's id is its type).
 */
export const PRICE_PANE = "price";

/** The tool that inspects and selects rather than draws; no drawing tool may take its name. */
export const CURSOR = "cursor";

/** What a press on the plot does: inspect and select, or draw with the tool of that type. */
export type ChartTool = typeof CURSOR | (string & {});

/** What the person sees on the chart beyond the data: chosen by them, kept by the caller. */
export type ChartSettings = {
  /** The series view's `type` in the registry, such as "candles". */
  series: string;
  indicators: IndicatorConfig[];
  /** Anchors snap to the nearest open, high, low or close. */
  magnet: boolean;
  /** The drawing tool each toolbox category shows, by category: the one picked from it last. */
  categoryTools: Readonly<Record<string, string>>;
  /** The colors kept at hand in the color picker, in order. */
  swatches: readonly ChartColor[];
};

/** A point in CSS pixels, relative to the chart's top left corner. */
export type Point = { x: number; y: number };

/** The semantic tone of a horizontal reference line on the price pane. */
export type PriceLineTone = "up" | "down" | "warning" | "neutral";

/**
 * A read-only horizontal price level drawn across the price pane (such as an entry, liquidation or
 * resting order level). Never alters auto-scale bounds, drawings or pointer hit-testing.
 */
export type PriceLine = {
  id: string;
  price: number;
  label: string;
  tone: PriceLineTone;
  dashed?: boolean;
};
