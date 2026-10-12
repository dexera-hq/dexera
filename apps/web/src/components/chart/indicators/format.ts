// Number formats indicators share in the legend and on their scales.

// Counts such as volume use `formatVolume` from `lib/market-format.ts`, as the rest of the app does.

/** The most decimals an indicator's values show, and the finest step its pane's ticks take. */
export const STUDY_PRECISION = 8;
/** The decimals a value of one or more shows, and the fewest any value shows. */
const DECIMALS = 2;
/** The significant digits a value below one keeps. */
const SMALL_DIGITS = 4;

const formats = new Map<number, Intl.NumberFormat>();
/** The format for `decimals`, made once. A zero is never signed, so a value that rounds to zero,
 *  or a tick at minus zero, does not read "-0". */
function format(decimals: number): Intl.NumberFormat {
  let found = formats.get(decimals);
  if (!found) {
    found = new Intl.NumberFormat("en-US", {
      maximumFractionDigits: decimals,
      signDisplay: "negative",
    });
    formats.set(decimals, found);
  }
  return found;
}

/**
 * "1,234.57", "0.0001235": for values that are not prices, such as an oscillator's. Values below
 * one keep four significant digits, so a study on a market priced in fractions of a cent reads.
 */
export function formatValue(value: number): string {
  const size = Math.abs(value);
  const decimals =
    size > 0 && size < 1
      ? Math.min(
          Math.max(SMALL_DIGITS - 1 - Math.floor(Math.log10(size)), DECIMALS),
          STUDY_PRECISION,
        )
      : DECIMALS;
  return format(decimals).format(value);
}
