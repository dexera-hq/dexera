import type { ApprovedFxSymbol } from "../../../contracts/generated/typescript/contracts";
import {
  APPROVED_FX_SYMBOLS,
  PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT,
  PROVIDER_BATCH_MAX_INSTRUMENTS,
} from "../../../contracts/generated/typescript/contracts";
import { BATCH_KEY_PATTERN, ONE_MINUTE_MS } from "./provider-batch-constants";
import {
  ProviderBatchAdapterError,
  type ProviderBatchNormalizationContext,
  type ValidContext,
} from "./provider-batch-types";
import { compareSymbols, isRecord, parseTimestamp } from "./provider-batch-validation";

function parseContextTimestamp(
  value: unknown,
  minuteAligned: boolean,
): { value: string; time: number } {
  try {
    return parseTimestamp(value, minuteAligned);
  } catch {
    throw new ProviderBatchAdapterError("NORMALIZATION_CONTEXT_INVALID");
  }
}

export function validateContext(context: ProviderBatchNormalizationContext): ValidContext {
  if (
    !isRecord(context) ||
    typeof context.batchKey !== "string" ||
    !BATCH_KEY_PATTERN.test(context.batchKey) ||
    !Array.isArray(context.expectedInstruments) ||
    context.expectedInstruments.length === 0 ||
    context.expectedInstruments.length > PROVIDER_BATCH_MAX_INSTRUMENTS
  ) {
    throw new ProviderBatchAdapterError("NORMALIZATION_CONTEXT_INVALID");
  }

  const expected = new Set<ApprovedFxSymbol>();
  for (const value of context.expectedInstruments as readonly unknown[]) {
    const instrument = APPROVED_FX_SYMBOLS.find((candidate) => candidate === value);
    if (instrument === undefined || expected.has(instrument)) {
      throw new ProviderBatchAdapterError("NORMALIZATION_CONTEXT_INVALID");
    }
    expected.add(instrument);
  }

  const receivedAt = parseContextTimestamp(context.receivedAt, false);
  const normalizedAt = parseContextTimestamp(context.normalizedAt, false);
  const windowStart = parseContextTimestamp(context.windowStart, true);
  const windowEnd = parseContextTimestamp(context.windowEnd, true);
  if (
    windowEnd.time <= windowStart.time ||
    windowEnd.time - windowStart.time > PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT * ONE_MINUTE_MS ||
    receivedAt.time < windowEnd.time ||
    normalizedAt.time < receivedAt.time
  ) {
    throw new ProviderBatchAdapterError("NORMALIZATION_CONTEXT_INVALID");
  }

  return {
    batchKey: context.batchKey,
    receivedAt: receivedAt.value,
    receivedAtMs: receivedAt.time,
    normalizedAt: normalizedAt.value,
    normalizedAtMs: normalizedAt.time,
    windowStart: windowStart.value,
    windowStartMs: windowStart.time,
    windowEnd: windowEnd.value,
    windowEndMs: windowEnd.time,
    expectedInstruments: [...expected].sort(compareSymbols),
  };
}
