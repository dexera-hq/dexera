import { ChartHistogramIcon } from "@hugeicons/core-free-icons";
import { differenceOf, emaOf } from "./compute";
import { defineIndicator, INDICATOR_CATEGORIES } from "./indicator";
import { lengthOption, priceInput, sourceOption } from "./inputs";

/**
 * Moving average convergence divergence: the gap between a fast and a slow EMA, its own EMA as a
 * signal line, and the gap between the two as a histogram.
 */
export const macd = defineIndicator({
  type: "macd",
  name: "MACD",
  icon: ChartHistogramIcon,
  category: INDICATOR_CATEGORIES.momentum,
  description:
    "The gap between a fast and a slow average, with a signal line; crossings mark turns.",
  keywords: ["moving average convergence divergence", "oscillator", "momentum"],
  placement: "pane",
  options: {
    fast: lengthOption(12, "Fast length"),
    slow: lengthOption(26, "Slow length"),
    signal: lengthOption(9, "Signal length"),
    source: sourceOption(),
  },
  label: (options) => `MACD ${options.fast} ${options.slow} ${options.signal}`,
  create: (options) => {
    const prices = priceInput(options.source);
    const fast: number[] = [];
    const slow: number[] = [];
    const line: number[] = [];
    const signal: number[] = [];
    const histogram: number[] = [];
    return {
      update: (bars, from) => {
        prices.update(bars, from);
        emaOf(prices.values, options.fast, fast, from);
        emaOf(prices.values, options.slow, slow, from);
        differenceOf(fast, slow, line, from);
        emaOf(line, options.signal, signal, from);
        differenceOf(line, signal, histogram, from);
      },
      plots: [
        { kind: "level", value: 0 },
        {
          kind: "histogram",
          label: "Histogram",
          values: histogram,
          color: (index) => ((histogram[index] ?? 0) >= 0 ? "up" : "down"),
          opacity: 0.5,
        },
        { kind: "line", label: "MACD", values: line, color: "accent" },
        { kind: "line", label: "Signal", values: signal, color: "accent+1" },
      ],
    };
  },
});
