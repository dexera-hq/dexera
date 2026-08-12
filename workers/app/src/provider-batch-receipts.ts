import type {
  NormalizedProviderBatch,
  ProviderBatchValidationFinding,
} from "../../../contracts/generated/typescript/contracts";
import type { LicensingMode, ValidContext } from "./provider-batch-types";
import { baseBatch, compareFindings, finding, instrumentId } from "./provider-batch-values";

export function rejectedBatch(
  context: ValidContext,
  providerAt: string,
  licensing: Exclude<LicensingMode, "restricted">,
  inputFinding: ProviderBatchValidationFinding,
): NormalizedProviderBatch {
  return {
    ...baseBatch(context, licensing, providerAt),
    availability: "unavailable",
    completeness: "empty",
    freshness: "not_applicable",
    validation: "rejected",
    instruments: [],
    findings: [inputFinding],
  };
}

export function quarantinedBatch(
  context: ValidContext,
  providerAt: string,
  additionalFinding?: ProviderBatchValidationFinding,
): NormalizedProviderBatch {
  return {
    ...baseBatch(context, "restricted", providerAt),
    availability: "unavailable",
    completeness: "empty",
    freshness: "not_applicable",
    validation: "quarantined",
    instruments: context.expectedInstruments.map((instrument) => ({
      instrument_id: instrumentId(instrument),
      instrument,
      availability: "unavailable",
      completeness: "empty",
      freshness: "not_applicable",
      bars: [],
    })),
    findings: [
      finding("LICENSING_RESTRICTED", "error"),
      ...(additionalFinding === undefined ? [] : [additionalFinding]),
      finding("SOURCE_UNAVAILABLE", "warning"),
    ].sort(compareFindings),
  };
}
