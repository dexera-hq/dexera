import { ChartBreakoutSquareIcon } from "@hugeicons/core-free-icons";
import { deviationOf, smaOf } from "./compute";
import { defineIndicator, INDICATOR_CATEGORIES } from "./indicator";
import { lengthOption, priceInput, sourceOption } from "./inputs";

/** A moving average with bands a number of standard deviations above and below it. */
export const bollingerBands = defineIndicator({
  type: "bollinger",
  name: "Bollinger Bands",
  icon: ChartBreakoutSquareIcon,
  category: INDICATOR_CATEGORIES.volatility,
  description:
    "A moving average with bands that widen as prices swing more and narrow as they calm.",
  keywords: ["BB", "bands", "deviation", "volatility"],
  placement: "overlay",
  options: {
    length: lengthOption(20),
    deviations: {
      kind: "number",
      label: "Deviations",
      default: 2,
      min: 0.1,
      max: 10,
      step: 0.1,
    },
    source: sourceOption(),
  },
  label: (options) => `BB ${options.length} ${options.deviations}`,
  create: (options) => {
    const prices = priceInput(options.source);
    const basis: number[] = [];
    const deviation: number[] = [];
    const upper: number[] = [];
    const lower: number[] = [];
    return {
      update: (bars, from) => {
        prices.update(bars, from);
        smaOf(prices.values, options.length, basis, from);
        deviationOf(prices.values, basis, options.length, deviation, from);
        upper.length = basis.length;
        lower.length = basis.length;
        for (let index = Math.max(0, from); index < basis.length; index += 1) {
          const middle = basis[index] ?? Number.NaN;
          const spread = (deviation[index] ?? Number.NaN) * options.deviations;
          upper[index] = middle + spread;
          lower[index] = middle - spread;
        }
      },
      plots: [
        { kind: "band", upper, lower, color: "accent", opacity: 0.07 },
        {
          kind: "line",
          label: "Basis",
          values: basis,
          color: "accent+1",
          width: 1,
        },
        {
          kind: "line",
          label: "Upper",
          values: upper,
          color: "accent",
          width: 1,
        },
        {
          kind: "line",
          label: "Lower",
          values: lower,
          color: "accent",
          width: 1,
        },
      ],
    };
  },
});
