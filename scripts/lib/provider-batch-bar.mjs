import { assertAllowedFields } from "./provider-batch-structure.mjs";
import {
  FRESH_MAX_AGE_MS,
  ONE_MINUTE_MS,
  compareDecimals,
  decimal,
  fail,
  timestamp,
} from "./provider-batch-values.mjs";

const BAR_FIELDS = new Set([
  "id",
  "schema_version",
  "instrument_id",
  "instrument",
  "interval",
  "observed_at",
  "published_at",
  "price_basis",
  "open",
  "high",
  "low",
  "close",
]);

export function assertBar(bar, series, windowStart, windowEnd, providerAt) {
  assertAllowedFields(bar, BAR_FIELDS);
  const observedAt = timestamp(bar.observed_at, true);
  const publishedAt = timestamp(bar.published_at);
  if (
    bar.schema_version !== "1.0.0" ||
    bar.interval !== "PT1M" ||
    !new Set(["mid", "bid", "ask"]).has(bar.price_basis)
  ) {
    fail("SCHEMA_INVALID");
  }
  if (bar.instrument !== series.instrument) {
    fail("SYMBOL_INVALID");
  }
  if (bar.instrument_id !== series.instrument_id) {
    fail("INSTRUMENT_ID_INVALID");
  }
  if (bar.id !== `bar:${series.instrument_id}:${bar.observed_at}`) {
    fail("INSTRUMENT_ID_INVALID");
  }
  if (observedAt < windowStart || observedAt >= windowEnd) {
    fail("TIMESTAMP_INVALID");
  }
  const intervalEnd = observedAt + ONE_MINUTE_MS;
  if (publishedAt < intervalEnd || publishedAt > providerAt) {
    fail("TIMESTAMP_INVALID");
  }

  const open = decimal(bar.open);
  const high = decimal(bar.high);
  const low = decimal(bar.low);
  const close = decimal(bar.close);
  if (
    compareDecimals(high, open) < 0 ||
    compareDecimals(high, close) < 0 ||
    compareDecimals(high, low) < 0 ||
    compareDecimals(low, open) > 0 ||
    compareDecimals(low, close) > 0
  ) {
    fail("OHLC_INVALID");
  }
  return { observedAt, publishedAt, intervalEnd };
}

export function isLatePublication(detail) {
  return detail.publishedAt - detail.intervalEnd > FRESH_MAX_AGE_MS;
}
