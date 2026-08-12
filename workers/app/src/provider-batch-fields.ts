import type {
  ApprovedFxSymbol,
  ProviderBatchFindingCode,
} from "../../../contracts/generated/typescript/contracts";
import type { DecimalValue } from "./provider-batch-types";
import {
  DECIMAL_PATTERN,
  PROVIDER_SYMBOLS,
  failInput,
  isBoundedString,
  isRecord,
} from "./provider-batch-values";

export function assertExactFields(
  value: unknown,
  fields: ReadonlySet<string>,
): Record<string, unknown> {
  if (!isRecord(value)) {
    failInput("SCHEMA_INVALID");
  }
  if (Object.keys(value).some((key) => !fields.has(key))) {
    failInput("UNKNOWN_FIELD");
  }
  if ([...fields].some((key) => !Object.hasOwn(value, key))) {
    failInput("SCHEMA_INVALID");
  }
  return value;
}

export function parseEnum<T extends string>(
  value: unknown,
  values: readonly T[],
  code: ProviderBatchFindingCode = "SCHEMA_INVALID",
): T {
  if (!isBoundedString(value)) {
    if (typeof value === "string") {
      failInput("BATCH_OVERSIZED");
    }
    failInput(code);
  }
  const candidate = values.find((entry) => entry === value);
  if (candidate === undefined) {
    failInput(code);
  }
  return candidate;
}

export function parseDecimal(
  value: unknown,
  instrument: ApprovedFxSymbol,
  observedAt: string,
): { source: string; decimal: DecimalValue } {
  if (!isBoundedString(value)) {
    if (typeof value === "string") {
      failInput("BATCH_OVERSIZED");
    }
    failInput("DECIMAL_INVALID", "bar", instrument, observedAt);
  }
  if (!DECIMAL_PATTERN.test(value)) {
    failInput("DECIMAL_INVALID", "bar", instrument, observedAt);
  }
  const [whole, fraction] = value.split(".") as [string, string];
  return {
    source: value,
    decimal: { scaled: BigInt(`${whole}${fraction}`), scale: fraction.length },
  };
}

export function parseProviderSymbol(value: unknown): ApprovedFxSymbol {
  if (!isBoundedString(value)) {
    if (typeof value === "string") {
      failInput("BATCH_OVERSIZED");
    }
    failInput("SYMBOL_INVALID");
  }
  const instrument = PROVIDER_SYMBOLS.get(value);
  if (instrument === undefined) {
    failInput("SYMBOL_INVALID");
  }
  return instrument;
}
