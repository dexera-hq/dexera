import type {
  NormalizedProviderBatch,
  ProviderBatchValidationReceipt,
} from "../../../contracts/generated/typescript/contracts";
import {
  APPROVED_FX_SYMBOLS,
  PROVIDER_BATCH_FINDING_CODES,
  SCHEMA_VERSION,
} from "../../../contracts/generated/typescript/contracts";
import syntheticFixture from "../../../fixtures/provider/v1/synthetic-provider-batch.json";
import { apiError, json } from "./http";
import {
  SyntheticFxProviderBatchAdapter,
  type ProviderBatchAdapter,
  type ProviderBatchNormalizationContext,
} from "./provider-batch";

export interface ProviderBatchValidationInput {
  input: unknown;
  context: ProviderBatchNormalizationContext;
}

export type ProviderBatchValidationInputProvider = () => ProviderBatchValidationInput;

interface SyntheticFixture {
  base_input: unknown;
  contexts: Record<string, ProviderBatchNormalizationContext>;
}

const fixture = syntheticFixture as unknown as SyntheticFixture;
const defaultAdapter = new SyntheticFxProviderBatchAdapter();

function defaultInputProvider(): ProviderBatchValidationInput {
  const context = fixture.contexts.complete;
  if (context === undefined) {
    throw new Error("The licensed-safe validation fixture is incomplete");
  }
  return {
    input: structuredClone(fixture.base_input),
    context: structuredClone(context),
  };
}

function instrumentId(instrument: string): string {
  return `fx:${instrument.toLowerCase().replace("/", "-")}`;
}

export function createProviderBatchValidationReceipt(
  batch: NormalizedProviderBatch,
  correlationId: string,
): ProviderBatchValidationReceipt {
  const coveredIds = new Set(
    batch.instruments
      .filter((series) => series.bars.length > 0)
      .map((series) => series.instrument_id),
  );
  const instrumentIds = APPROVED_FX_SYMBOLS.map(instrumentId).filter((id) => coveredIds.has(id));
  const findingCodes = new Set(batch.findings.map((finding) => finding.code));

  return {
    id: `receipt:${batch.id}`,
    schema_version: SCHEMA_VERSION,
    correlation_id: correlationId,
    normalized_at: batch.normalized_at,
    window_start: batch.window_start,
    window_end: batch.window_end,
    validation: batch.validation,
    availability: batch.availability,
    completeness: batch.completeness,
    freshness: batch.freshness,
    counts: {
      expected_instruments: batch.expected_instruments.length,
      covered_instruments: instrumentIds.length,
      normalized_bars: batch.instruments.reduce((count, series) => count + series.bars.length, 0),
      findings: batch.findings.length,
    },
    instrument_ids: instrumentIds,
    finding_codes: PROVIDER_BATCH_FINDING_CODES.filter((code) => findingCodes.has(code)),
  };
}

export function handleBatchValidationRequest(
  request: Request,
  requestId: () => string,
  inputProvider: ProviderBatchValidationInputProvider = defaultInputProvider,
  adapter: ProviderBatchAdapter = defaultAdapter,
): Response {
  if (request.method !== "GET") {
    return apiError(
      "method_not_allowed",
      "The batch-validation endpoint only accepts GET requests.",
      405,
      requestId(),
      { allow: "GET" },
    );
  }

  const correlationId = requestId();
  try {
    const { input, context } = inputProvider();
    const batch = adapter.normalize(input, context);
    return json(createProviderBatchValidationReceipt(batch, correlationId));
  } catch {
    return apiError(
      "batch_validation_failed",
      "The provider batch could not be validated.",
      500,
      correlationId,
    );
  }
}
