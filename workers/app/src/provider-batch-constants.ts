import {
  APPROVED_FX_SYMBOLS,
  PROVIDER_BATCH_FINDING_CODES,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
} from "../../../contracts/generated/typescript/contracts";

export const ONE_MINUTE_MS = 60_000;
export const FRESH_MAX_AGE_MS = 120_000;
export const DELAYED_MAX_AGE_MS = 900_000;
export const MAX_SCALAR_LENGTH = 64;
export const MAX_TOTAL_BARS =
  PROVIDER_BATCH_MAX_INSTRUMENTS * PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT;
export const ROOT_FIELDS = new Set([
  "schema_version",
  "provider_at",
  "licensing",
  "availability",
  "bars",
]);
export const BAR_FIELDS = new Set([
  "symbol",
  "observed_at",
  "published_at",
  "price_basis",
  "open",
  "high",
  "low",
  "close",
]);
export const DECIMAL_PATTERN = /^(?=.*[1-9])(?:0|[1-9][0-9]*)\.[0-9]{1,18}$/;
export const PROVIDER_SYMBOLS = new Map(
  APPROVED_FX_SYMBOLS.map((instrument) => [instrument.replace("/", ""), instrument]),
);
export const SYMBOL_PRIORITY = new Map(
  APPROVED_FX_SYMBOLS.map((instrument, index) => [instrument, index]),
);
export const FINDING_PRIORITY = new Map(
  PROVIDER_BATCH_FINDING_CODES.map((code, index) => [code, index]),
);

export const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const MINUTE_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/;
export const BATCH_KEY_PATTERN = /^[a-z0-9][a-z0-9.-]{0,63}$/;
