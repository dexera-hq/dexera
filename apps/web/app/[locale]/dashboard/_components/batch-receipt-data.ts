import {
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  SCHEMA_VERSION,
  type ProviderBatchValidationReceipt,
} from "../../../../../../contracts/generated/typescript/contracts";
import {
  AVAILABILITY_STATES,
  COMPLETENESS_STATES,
  FRESHNESS_STATES,
  VALIDATION_STATES,
  assertCorrelationId,
  assertReceiptId,
  parseFindingCodes,
  parseInstrumentIds,
} from "./batch-receipt-fields";
import {
  assertExactKeys,
  assertInteger,
  assertOneOf,
  assertRecord,
  assertTimestamp,
  fail,
} from "./batch-receipt-validation";

const ROOT_KEYS = [
  "id",
  "schema_version",
  "correlation_id",
  "normalized_at",
  "window_start",
  "window_end",
  "validation",
  "availability",
  "completeness",
  "freshness",
  "counts",
  "instrument_ids",
  "finding_codes",
] as const;
const COUNT_KEYS = [
  "expected_instruments",
  "covered_instruments",
  "normalized_bars",
  "findings",
] as const;
export function parseProviderBatchValidationReceipt(
  value: unknown,
): ProviderBatchValidationReceipt {
  const receipt = assertRecord(value, "root");
  assertExactKeys(receipt, ROOT_KEYS, "root");
  assertReceiptId(receipt.id);
  if (receipt.schema_version !== SCHEMA_VERSION) {
    fail("schema_version is not supported");
  }
  assertCorrelationId(receipt.correlation_id);

  const normalizedAt = assertTimestamp(receipt.normalized_at, "normalized_at");
  const windowStart = assertTimestamp(receipt.window_start, "window_start");
  const windowEnd = assertTimestamp(receipt.window_end, "window_end");
  if (windowStart > windowEnd || windowEnd > normalizedAt) {
    fail("time window must be ordered and no later than normalized_at");
  }

  assertOneOf(receipt.validation, VALIDATION_STATES, "validation");
  assertOneOf(receipt.availability, AVAILABILITY_STATES, "availability");
  assertOneOf(receipt.completeness, COMPLETENESS_STATES, "completeness");
  assertOneOf(receipt.freshness, FRESHNESS_STATES, "freshness");

  const counts = assertRecord(receipt.counts, "counts");
  assertExactKeys(counts, COUNT_KEYS, "counts");
  const expectedInstruments = assertInteger(
    counts.expected_instruments,
    1,
    PROVIDER_BATCH_MAX_INSTRUMENTS,
    "counts.expected_instruments",
  );
  const coveredInstruments = assertInteger(
    counts.covered_instruments,
    0,
    PROVIDER_BATCH_MAX_INSTRUMENTS,
    "counts.covered_instruments",
  );
  const normalizedBars = assertInteger(
    counts.normalized_bars,
    0,
    PROVIDER_BATCH_MAX_INSTRUMENTS * PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
    "counts.normalized_bars",
  );
  const findings = assertInteger(counts.findings, 0, 40_960, "counts.findings");
  const instrumentIds = parseInstrumentIds(receipt.instrument_ids);
  const findingCodes = parseFindingCodes(receipt.finding_codes);

  if (coveredInstruments > expectedInstruments || coveredInstruments !== instrumentIds.length) {
    fail("covered instrument count is inconsistent");
  }
  if (findingCodes.length > findings || (findings > 0 && findingCodes.length === 0)) {
    fail("finding count is inconsistent");
  }

  return {
    id: receipt.id,
    schema_version: SCHEMA_VERSION,
    correlation_id: receipt.correlation_id,
    normalized_at: normalizedAt,
    window_start: windowStart,
    window_end: windowEnd,
    validation: receipt.validation,
    availability: receipt.availability,
    completeness: receipt.completeness,
    freshness: receipt.freshness,
    counts: {
      expected_instruments: expectedInstruments,
      covered_instruments: coveredInstruments,
      normalized_bars: normalizedBars,
      findings,
    },
    instrument_ids: instrumentIds,
    finding_codes: findingCodes,
  };
}
