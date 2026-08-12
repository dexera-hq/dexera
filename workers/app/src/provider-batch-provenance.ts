import type {
  ApprovedFxSymbol,
  LicensingState,
  NormalizedProviderBatch,
} from "../../../contracts/generated/typescript/contracts";
import { SCHEMA_VERSION } from "../../../contracts/generated/typescript/contracts";
import type { LicensingMode, ValidContext } from "./provider-batch-types";

function compactMinute(timestamp: string): string {
  return `${timestamp.replaceAll("-", "").replace(":", "").slice(0, 13).toLowerCase()}z`;
}

export function instrumentId(instrument: ApprovedFxSymbol): string {
  return `fx:${instrument.toLowerCase().replace("/", "-")}`;
}

function licensingState(mode: LicensingMode, batchKey: string): LicensingState {
  if (mode === "fixture") {
    return {
      schema_version: SCHEMA_VERSION,
      state: "fixture",
      fixture_id: `licensed-safe:normalized-fx-${batchKey}-v1`,
    };
  }
  if (mode === "licensed") {
    return {
      schema_version: SCHEMA_VERSION,
      state: "licensed",
      rights_reference_id: "rights:opaque:approved-v1",
    };
  }
  return {
    schema_version: SCHEMA_VERSION,
    state: "restricted",
    rights_reference_id: "rights:opaque:restricted-v1",
    restrictions: ["processing_not_permitted"],
  };
}

function source(
  context: ValidContext,
  licensing: LicensingMode,
  providerAt: string,
): NormalizedProviderBatch["source"] {
  const minute = compactMinute(providerAt);
  const providerSource = licensing === "fixture";
  return {
    id: `source-ref:licensed-safe:${context.batchKey}:${minute}`,
    schema_version: SCHEMA_VERSION,
    source_id: providerSource
      ? "fixture:licensed-safe:synthetic-fx-v1"
      : "source:approved:opaque-fx-v1",
    source_batch_id: providerSource
      ? `source-batch:licensed-safe:${context.batchKey}:${minute}`
      : `source-batch:approved:opaque:${minute}`,
    provider_at: providerAt,
    received_at: context.receivedAt,
  };
}

export function baseBatch(
  context: ValidContext,
  licensing: LicensingMode,
  providerAt: string,
): Pick<
  NormalizedProviderBatch,
  | "id"
  | "schema_version"
  | "source"
  | "licensing"
  | "normalized_at"
  | "window_start"
  | "window_end"
  | "expected_instruments"
> {
  return {
    id: `batch:licensed-safe:${context.batchKey}:${compactMinute(context.normalizedAt)}`,
    schema_version: SCHEMA_VERSION,
    source: source(context, licensing, providerAt),
    licensing: licensingState(licensing, context.batchKey),
    normalized_at: context.normalizedAt,
    window_start: context.windowStart,
    window_end: context.windowEnd,
    expected_instruments: context.expectedInstruments,
  };
}
