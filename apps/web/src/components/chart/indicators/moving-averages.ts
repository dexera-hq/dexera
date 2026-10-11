import { ChartAverageIcon, ChartLineData02Icon } from "@hugeicons/core-free-icons";
import type { Plugin } from "../plugin";
import { emaOf, smaOf } from "./compute";
import { defineIndicator, INDICATOR_CATEGORIES, type IndicatorDefinition } from "./indicator";
import { lengthOption, priceInput, sourceOption } from "./inputs";

/** A moving average of one price, drawn over the candles. */
function movingAverage(
  definition: Plugin & {
    short: string;
    description: string;
    period: number;
    kernel: typeof smaOf;
  },
): IndicatorDefinition {
  return defineIndicator({
    type: definition.type,
    name: definition.name,
    icon: definition.icon,
    category: INDICATOR_CATEGORIES.trend,
    description: definition.description,
    keywords: [definition.short, "MA", "average", "trend"],
    placement: "overlay",
    options: {
      length: lengthOption(definition.period),
      source: sourceOption(),
    },
    label: (options) => `${definition.short} ${options.length}`,
    create: (options) => {
      const prices = priceInput(options.source);
      const values: number[] = [];
      return {
        update: (bars, from) => {
          prices.update(bars, from);
          definition.kernel(prices.values, options.length, values, from);
        },
        plots: [{ kind: "line", label: definition.short, values, color: "accent" }],
      };
    },
  });
}

export const simpleMovingAverage = movingAverage({
  type: "sma",
  name: "Simple moving average",
  short: "SMA",
  icon: ChartAverageIcon,
  description: "The mean price of the last bars, weighting each equally.",
  period: 20,
  kernel: smaOf,
});

export const exponentialMovingAverage = movingAverage({
  type: "ema",
  name: "Exponential moving average",
  short: "EMA",
  icon: ChartLineData02Icon,
  description: "A moving average that weights recent bars more, so it turns sooner.",
  period: 50,
  kernel: emaOf,
});
