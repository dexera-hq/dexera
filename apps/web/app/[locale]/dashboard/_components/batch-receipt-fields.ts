import {
  PROVIDER_BATCH_FINDING_CODES,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
  type ProviderBatchFindingCode,
} from "../../../../../../contracts/generated/typescript/contracts";
import { assertOneOf, assertUnique, fail } from "./batch-receipt-validation";

const VALIDATION_STATES = ["accepted", "quarantined", "rejected"] as const;
const AVAILABILITY_STATES = ["available", "market_closed", "unavailable"] as const;
const COMPLETENESS_STATES = ["complete", "partial", "empty"] as const;
const FRESHNESS_STATES = ["fresh", "delayed", "stale", "not_applicable"] as const;
const RECEIPT_ID_PATTERN = /^receipt:batch:[a-z0-9][a-z0-9:.-]*$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INSTRUMENT_ID_PATTERN = /^fx:[a-z]{3}-[a-z]{3}$/;

function assertReceiptId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !RECEIPT_ID_PATTERN.test(value)) {
    fail("id is not supported");
  }
}

function assertCorrelationId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    fail("correlation_id must be a UUID");
  }
}

function parseInstrumentIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > PROVIDER_BATCH_MAX_INSTRUMENTS) {
    fail(
      `instrument_ids must contain no more than ${String(PROVIDER_BATCH_MAX_INSTRUMENTS)} entries`,
    );
  }
  const ids = value.map((entry, index) => {
    if (typeof entry !== "string" || !INSTRUMENT_ID_PATTERN.test(entry)) {
      fail(`instrument_ids[${String(index)}] is not a canonical FX instrument ID`);
    }
    return entry;
  });
  assertUnique(ids, "instrument_ids");
  return ids;
}

function parseFindingCodes(value: unknown): ProviderBatchFindingCode[] {
  if (!Array.isArray(value) || value.length > PROVIDER_BATCH_FINDING_CODES.length) {
    fail(
      `finding_codes must contain no more than ${String(PROVIDER_BATCH_FINDING_CODES.length)} entries`,
    );
  }
  const codes = value.map((entry, index) => {
    assertOneOf(entry, PROVIDER_BATCH_FINDING_CODES, `finding_codes[${String(index)}]`);
    return entry;
  });
  assertUnique(codes, "finding_codes");
  return codes;
}

export {
  AVAILABILITY_STATES,
  COMPLETENESS_STATES,
  FRESHNESS_STATES,
  VALIDATION_STATES,
  assertCorrelationId,
  assertReceiptId,
  parseFindingCodes,
  parseInstrumentIds,
};
