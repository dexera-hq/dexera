import type { ApprovedFxSymbol } from "../../../contracts/generated/typescript/contracts";
import { PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT } from "../../../contracts/generated/typescript/contracts";
import { parseBar } from "./provider-batch-bar";
import { assertExactFields, parseEnum } from "./provider-batch-fields";
import type { ParsedPayload, SyntheticBar, ValidContext } from "./provider-batch-types";
import {
  MAX_SCALAR_LENGTH,
  MAX_TOTAL_BARS,
  ROOT_FIELDS,
  compareSymbols,
  failInput,
  parseTimestamp,
} from "./provider-batch-values";

function validateBarSeries(bars: SyntheticBar[]): void {
  const counts = new Map<ApprovedFxSymbol, number>();
  for (const bar of bars) {
    const count = (counts.get(bar.symbol) ?? 0) + 1;
    if (count > PROVIDER_BATCH_MAX_BARS_PER_INSTRUMENT) {
      failInput("BATCH_OVERSIZED");
    }
    counts.set(bar.symbol, count);
  }

  const seen = new Set<string>();
  for (const bar of bars) {
    const key = `${bar.symbol}:${bar.observedAt}`;
    if (seen.has(key)) {
      failInput("DUPLICATE_BAR", "bar", bar.symbol, bar.observedAt);
    }
    seen.add(key);
  }
  for (let index = 1; index < bars.length; index += 1) {
    const previous = bars[index - 1];
    const current = bars[index];
    if (
      previous !== undefined &&
      current !== undefined &&
      (compareSymbols(previous.symbol, current.symbol) > 0 ||
        (previous.symbol === current.symbol && previous.observedAtMs > current.observedAtMs))
    ) {
      failInput("OUT_OF_ORDER_BAR", "bar", current.symbol, current.observedAt);
    }
  }
}

export function parsePayload(input: unknown, context: ValidContext): ParsedPayload {
  const payload = assertExactFields(input, ROOT_FIELDS);
  if (payload.schema_version !== "synthetic-fx/v1") {
    if (
      typeof payload.schema_version === "string" &&
      payload.schema_version.length > MAX_SCALAR_LENGTH
    ) {
      failInput("BATCH_OVERSIZED");
    }
    failInput("SCHEMA_INVALID");
  }
  const licensing = parseEnum(
    payload.licensing,
    ["fixture", "licensed", "restricted"] as const,
    "LICENSING_AMBIGUOUS",
  );
  const availability = parseEnum(payload.availability, [
    "available",
    "market_closed",
    "unavailable",
  ] as const);
  const providerAt = parseTimestamp(payload.provider_at, false);
  if (providerAt.time < context.windowEndMs || providerAt.time > context.receivedAtMs) {
    failInput("TIMESTAMP_INVALID");
  }
  if (!Array.isArray(payload.bars)) {
    failInput("SCHEMA_INVALID");
  }
  if (payload.bars.length > MAX_TOTAL_BARS) {
    failInput("BATCH_OVERSIZED");
  }

  if (licensing === "restricted") {
    return {
      licensing,
      providerAt: providerAt.value,
      providerAtMs: providerAt.time,
      availability,
      bars: [],
    };
  }

  const bars = payload.bars.map((bar) => parseBar(bar, context, providerAt.time));
  validateBarSeries(bars);
  if ((availability === "available") !== bars.length > 0) {
    failInput("STATE_INVALID");
  }
  return {
    licensing,
    providerAt: providerAt.value,
    providerAtMs: providerAt.time,
    availability,
    bars,
  };
}
