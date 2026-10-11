// Options many indicators share, and the bar prices they can read.
import { keysOf } from "@/lib/records";
import type { ChoiceOption, NumberOption } from "../options";
import type { ChartBar, Values } from "../types";
import { pick } from "./compute";

/** The prices of a bar an indicator can read, with their names in its settings. */
export const PRICE_SOURCES = {
  close: { label: "Close", read: (bar: ChartBar) => bar.close },
  open: { label: "Open", read: (bar: ChartBar) => bar.open },
  high: { label: "High", read: (bar: ChartBar) => bar.high },
  low: { label: "Low", read: (bar: ChartBar) => bar.low },
  hl2: {
    label: "High and low average",
    read: (bar: ChartBar) => (bar.high + bar.low) / 2,
  },
  hlc3: {
    label: "Typical price",
    read: (bar: ChartBar) => (bar.high + bar.low + bar.close) / 3,
  },
  ohlc4: {
    label: "Open, high, low and close average",
    read: (bar: ChartBar) => (bar.open + bar.high + bar.low + bar.close) / 4,
  },
} as const;

export type PriceSource = keyof typeof PRICE_SOURCES;

/** Reads the `source` price of a bar. */
export function priceOf(source: PriceSource): (bar: ChartBar) => number {
  return PRICE_SOURCES[source].read;
}

/**
 * The `source` price of every bar, for an indicator's kernels to read: `update` refreshes it from
 * bar `from` onward, as the study's own `update` does.
 */
export function priceInput(source: PriceSource): {
  values: Values;
  update: (bars: readonly ChartBar[], from: number) => void;
} {
  const read = priceOf(source);
  const values: number[] = [];
  return {
    values,
    update: (bars: readonly ChartBar[], from: number) => pick(bars, read, values, from),
  };
}

/** Which price of each bar an indicator reads; its value is typed as a `PriceSource`. */
export function sourceOption(fallback: PriceSource = "close"): ChoiceOption<PriceSource> {
  return {
    kind: "choice",
    label: "Source",
    default: fallback,
    choices: keysOf(PRICE_SOURCES).map((value) => ({
      value,
      label: PRICE_SOURCES[value].label,
    })),
  };
}

/** The most bars an indicator's length reaches back. */
const MAX_LENGTH = 500;

/** A whole number of bars, such as a moving average's length. */
export function lengthOption(fallback: number, label = "Length"): NumberOption {
  return { kind: "number", label, default: fallback, min: 1, max: MAX_LENGTH, step: 1 };
}
