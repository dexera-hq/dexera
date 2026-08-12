import type {
  ApprovedFxSymbol,
  NormalizedProviderBatch,
  ProviderBatchValidationFinding,
} from "../../../contracts/generated/typescript/contracts";

export interface ProviderBatchNormalizationContext {
  batchKey: string;
  receivedAt: string;
  normalizedAt: string;
  windowStart: string;
  windowEnd: string;
  expectedInstruments: readonly ApprovedFxSymbol[];
}

export interface ProviderBatchAdapter {
  normalize(input: unknown, context: ProviderBatchNormalizationContext): NormalizedProviderBatch;
}

export type ProviderBatchAdapterErrorCode = "NORMALIZATION_CONTEXT_INVALID";

export class ProviderBatchAdapterError extends Error {
  readonly code: ProviderBatchAdapterErrorCode;

  constructor(code: ProviderBatchAdapterErrorCode) {
    super(`Provider batch adapter failed: ${code}`);
    this.name = "ProviderBatchAdapterError";
    this.code = code;
  }
}

export type LicensingMode = "fixture" | "licensed" | "restricted";
export type SourceAvailability = "available" | "market_closed" | "unavailable";
export type PriceBasis = "mid" | "bid" | "ask";

export interface SyntheticBar {
  symbol: ApprovedFxSymbol;
  observedAt: string;
  observedAtMs: number;
  publishedAt: string;
  publishedAtMs: number;
  priceBasis: PriceBasis;
  open: string;
  high: string;
  low: string;
  close: string;
}

export interface ParsedPayload {
  licensing: LicensingMode;
  providerAt: string;
  providerAtMs: number;
  availability: SourceAvailability;
  bars: SyntheticBar[];
}

export interface ValidContext {
  batchKey: string;
  receivedAt: string;
  receivedAtMs: number;
  normalizedAt: string;
  normalizedAtMs: number;
  windowStart: string;
  windowStartMs: number;
  windowEnd: string;
  windowEndMs: number;
  expectedInstruments: ApprovedFxSymbol[];
}

export interface DecimalValue {
  scaled: bigint;
  scale: number;
}

export class InputFinding extends Error {
  readonly finding: ProviderBatchValidationFinding;

  constructor(finding: ProviderBatchValidationFinding) {
    super(finding.code);
    this.name = "InputFinding";
    this.finding = finding;
  }
}
