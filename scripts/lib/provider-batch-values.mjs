import { APPROVED_FX_SYMBOLS } from "./instrument-catalog.mjs";

export const PROVIDER_BATCH_MAX_INSTRUMENTS = 28;
export const PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT = 1440;
export const ONE_MINUTE_MS = 60_000;
export const FRESH_MAX_AGE_MS = 120_000;
export const DELAYED_MAX_AGE_MS = 900_000;

export const PROVIDER_BATCH_FINDING_CODES = [
  "SCHEMA_INVALID",
  "UNKNOWN_FIELD",
  "LICENSING_AMBIGUOUS",
  "LICENSING_RESTRICTED",
  "BATCH_OVERSIZED",
  "TIMESTAMP_INVALID",
  "SYMBOL_INVALID",
  "INSTRUMENT_ID_INVALID",
  "DECIMAL_INVALID",
  "OHLC_INVALID",
  "DUPLICATE_BAR",
  "OUT_OF_ORDER_BAR",
  "LATE_BAR",
  "BAR_GAP",
  "PARTIAL_BATCH",
  "STALE_BATCH",
  "MARKET_CLOSED",
  "SOURCE_UNAVAILABLE",
  "STATE_INVALID",
];

export const CODE_PRIORITY = new Map(
  PROVIDER_BATCH_FINDING_CODES.map((code, index) => [code, index]),
);
export const INSTRUMENT_PRIORITY = new Map(
  APPROVED_FX_SYMBOLS.map((instrument, index) => [instrument, index]),
);

const CANONICAL_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MINUTE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/;
const DECIMAL = /^(?=.*[1-9])(?:0|[1-9][0-9]*)\.[0-9]{1,18}$/;

export class ProviderBatchValidationError extends Error {
  constructor(code) {
    super(`Normalized provider batch semantic validation failed: ${code}`);
    this.name = "ProviderBatchValidationError";
    this.code = code;
  }
}

export function fail(code) {
  throw new ProviderBatchValidationError(code);
}

export function timestamp(value, minuteAligned = false) {
  const pattern = minuteAligned ? MINUTE_TIMESTAMP : CANONICAL_TIMESTAMP;
  if (
    typeof value !== "string" ||
    !pattern.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  ) {
    fail("TIMESTAMP_INVALID");
  }
  return Date.parse(value);
}

export function decimal(value) {
  if (typeof value !== "string" || !DECIMAL.test(value)) {
    fail("DECIMAL_INVALID");
  }
  const [whole, fraction] = value.split(".");
  return { scaled: BigInt(`${whole}${fraction}`), scale: fraction.length };
}

export function compareDecimals(left, right) {
  const scale = Math.max(left.scale, right.scale);
  const leftScaled = left.scaled * 10n ** BigInt(scale - left.scale);
  const rightScaled = right.scaled * 10n ** BigInt(scale - right.scale);
  return leftScaled < rightScaled ? -1 : leftScaled > rightScaled ? 1 : 0;
}

export function assertCanonicalInstrument(instrument) {
  if (typeof instrument !== "string" || !APPROVED_FX_SYMBOLS.includes(instrument)) {
    fail("SYMBOL_INVALID");
  }
}

export function expectedBarTimes(windowStart, windowEnd) {
  const values = [];
  for (let current = windowStart; current < windowEnd; current += ONE_MINUTE_MS) {
    values.push(new Date(current).toISOString());
  }
  return values;
}

export function freshnessAt(lastObservationEnd, normalizedAt) {
  const age = normalizedAt - lastObservationEnd;
  if (age < 0) {
    fail("TIMESTAMP_INVALID");
  }
  if (age <= FRESH_MAX_AGE_MS) {
    return "fresh";
  }
  if (age <= DELAYED_MAX_AGE_MS) {
    return "delayed";
  }
  return "stale";
}
