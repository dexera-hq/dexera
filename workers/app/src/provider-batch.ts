import type { NormalizedProviderBatch } from "../../../contracts/generated/typescript/contracts";
import { parsePayload } from "./provider-batch-input";
import { normalizeAccepted } from "./provider-batch-output";
import { quarantinedBatch, rejectedBatch } from "./provider-batch-receipts";
import {
  InputFinding,
  type LicensingMode,
  type ProviderBatchAdapter,
  type ProviderBatchNormalizationContext,
} from "./provider-batch-types";
import { isRecord, validateContext } from "./provider-batch-values";

export {
  ProviderBatchAdapterError,
  type ProviderBatchAdapter,
  type ProviderBatchAdapterErrorCode,
  type ProviderBatchNormalizationContext,
} from "./provider-batch-types";

export class SyntheticFxProviderBatchAdapter implements ProviderBatchAdapter {
  normalize(
    input: unknown,
    rawContext: ProviderBatchNormalizationContext,
  ): NormalizedProviderBatch {
    const context = validateContext(rawContext);
    let providerAt = context.receivedAt;
    let licensing: LicensingMode = "fixture";
    if (
      isRecord(input) &&
      (input.licensing === "fixture" ||
        input.licensing === "licensed" ||
        input.licensing === "restricted")
    ) {
      licensing = input.licensing;
    }
    try {
      const payload = parsePayload(input, context);
      providerAt = payload.providerAt;
      licensing = payload.licensing;
      if (payload.licensing === "restricted") {
        return quarantinedBatch(context, payload.providerAt);
      }
      return normalizeAccepted(payload, context);
    } catch (error) {
      if (!(error instanceof InputFinding)) {
        throw error;
      }
      if (licensing === "restricted") {
        return quarantinedBatch(context, providerAt, error.finding);
      }
      return rejectedBatch(context, providerAt, licensing, error.finding);
    }
  }
}
