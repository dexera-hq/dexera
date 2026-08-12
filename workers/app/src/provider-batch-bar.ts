import { InputFinding, type PriceBasis } from "./provider-batch-types";
import type { SyntheticBar, ValidContext } from "./provider-batch-types";
import {
  assertExactFields,
  parseDecimal,
  parseEnum,
  parseProviderSymbol,
} from "./provider-batch-fields";
import {
  BAR_FIELDS,
  ONE_MINUTE_MS,
  compareDecimals,
  failInput,
  parseTimestamp,
} from "./provider-batch-values";

export function parseBar(
  value: unknown,
  context: ValidContext,
  providerAtMs: number,
): SyntheticBar {
  const bar = assertExactFields(value, BAR_FIELDS);
  const symbol = parseProviderSymbol(bar.symbol);
  if (!context.expectedInstruments.includes(symbol)) {
    failInput("SYMBOL_INVALID");
  }
  let observedAt: { value: string; time: number };
  let publishedAt: { value: string; time: number };
  try {
    observedAt = parseTimestamp(bar.observed_at, true);
    publishedAt = parseTimestamp(bar.published_at, false);
  } catch (error) {
    if (error instanceof InputFinding && error.finding.code === "BATCH_OVERSIZED") {
      throw error;
    }
    failInput("TIMESTAMP_INVALID", "instrument", symbol);
  }
  if (
    observedAt.time < context.windowStartMs ||
    observedAt.time >= context.windowEndMs ||
    publishedAt.time < observedAt.time + ONE_MINUTE_MS ||
    publishedAt.time > providerAtMs
  ) {
    failInput("TIMESTAMP_INVALID", "bar", symbol, observedAt.value);
  }

  const priceBasis = parseEnum<PriceBasis>(bar.price_basis, ["mid", "bid", "ask"]);
  const open = parseDecimal(bar.open, symbol, observedAt.value);
  const high = parseDecimal(bar.high, symbol, observedAt.value);
  const low = parseDecimal(bar.low, symbol, observedAt.value);
  const close = parseDecimal(bar.close, symbol, observedAt.value);
  if (
    compareDecimals(high.decimal, open.decimal) < 0 ||
    compareDecimals(high.decimal, close.decimal) < 0 ||
    compareDecimals(high.decimal, low.decimal) < 0 ||
    compareDecimals(low.decimal, open.decimal) > 0 ||
    compareDecimals(low.decimal, close.decimal) > 0
  ) {
    failInput("OHLC_INVALID", "bar", symbol, observedAt.value);
  }

  return {
    symbol,
    observedAt: observedAt.value,
    observedAtMs: observedAt.time,
    publishedAt: publishedAt.value,
    publishedAtMs: publishedAt.time,
    priceBasis,
    open: open.source,
    high: high.source,
    low: low.source,
    close: close.source,
  };
}
