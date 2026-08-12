import type {
  ApprovedFxSymbol,
  ProviderBatchFindingCode,
  ProviderBatchValidationFinding,
} from "../../../contracts/generated/typescript/contracts";
import {
  FINDING_PRIORITY,
  MAX_SCALAR_LENGTH,
  MINUTE_TIMESTAMP_PATTERN,
  SYMBOL_PRIORITY,
  TIMESTAMP_PATTERN,
} from "./provider-batch-constants";
import { InputFinding, type DecimalValue } from "./provider-batch-types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function finding(
  code: ProviderBatchFindingCode,
  severity: ProviderBatchValidationFinding["severity"] = "error",
  scope: ProviderBatchValidationFinding["scope"] = "batch",
  instrument?: ApprovedFxSymbol,
  observedAt?: string,
): ProviderBatchValidationFinding {
  return {
    code,
    severity,
    scope,
    ...(instrument === undefined ? {} : { instrument }),
    ...(observedAt === undefined ? {} : { observed_at: observedAt }),
  };
}

export function failInput(
  code: ProviderBatchFindingCode,
  scope: ProviderBatchValidationFinding["scope"] = "batch",
  instrument?: ApprovedFxSymbol,
  observedAt?: string,
): never {
  throw new InputFinding(finding(code, "error", scope, instrument, observedAt));
}

export function isBoundedString(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_SCALAR_LENGTH;
}

export function parseTimestamp(
  value: unknown,
  minuteAligned: boolean,
): { value: string; time: number } {
  if (!isBoundedString(value)) {
    if (typeof value === "string") {
      failInput("BATCH_OVERSIZED");
    }
    failInput("TIMESTAMP_INVALID");
  }
  const pattern = minuteAligned ? MINUTE_TIMESTAMP_PATTERN : TIMESTAMP_PATTERN;
  const time = Date.parse(value);
  if (!pattern.test(value) || !Number.isFinite(time) || new Date(time).toISOString() !== value) {
    failInput("TIMESTAMP_INVALID");
  }
  return { value, time };
}

export function compareDecimals(left: DecimalValue, right: DecimalValue): number {
  const scale = Math.max(left.scale, right.scale);
  const leftScaled = left.scaled * 10n ** BigInt(scale - left.scale);
  const rightScaled = right.scaled * 10n ** BigInt(scale - right.scale);
  return leftScaled < rightScaled ? -1 : leftScaled > rightScaled ? 1 : 0;
}

export function compareSymbols(left: ApprovedFxSymbol, right: ApprovedFxSymbol): number {
  return (SYMBOL_PRIORITY.get(left) ?? 0) - (SYMBOL_PRIORITY.get(right) ?? 0);
}

export function compareFindings(
  left: ProviderBatchValidationFinding,
  right: ProviderBatchValidationFinding,
): number {
  const code =
    (FINDING_PRIORITY.get(left.code) ?? Number.MAX_SAFE_INTEGER) -
    (FINDING_PRIORITY.get(right.code) ?? Number.MAX_SAFE_INTEGER);
  if (code !== 0) {
    return code;
  }
  const instrument =
    (SYMBOL_PRIORITY.get(left.instrument as ApprovedFxSymbol) ?? -1) -
    (SYMBOL_PRIORITY.get(right.instrument as ApprovedFxSymbol) ?? -1);
  return instrument === 0
    ? (left.observed_at ?? "").localeCompare(right.observed_at ?? "")
    : instrument;
}
