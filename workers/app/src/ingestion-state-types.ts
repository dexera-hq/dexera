import type {
  IngestionState,
  NormalizedProviderBatch,
  ProviderBatchFindingCode,
} from "../../../contracts/generated/typescript/contracts";

export type IngestionStreamId = IngestionState["stream_id"];
export type DegradedReason = IngestionState["degraded_reasons"][number];
export type DataThroughBasis = "observed" | "estimated_lower_bound";

export type DataThroughCoverage =
  { basis: DataThroughBasis; at: string } | { basis: "unknown" } | { basis: "not_applicable" };

export type AttemptOutcome = "accepted" | "failed" | "quarantined" | "rejected";

/** Contract-safe manifest lineage. The R2 object key stays out of operator responses. */
export interface StoredManifestReference {
  id: string;
  contentHash: string;
  byteLength: number;
  revision: number;
}

/**
 * The last accepted batch behind the current pointer. Never advanced by a failed attempt.
 * Ledger CHECK constraints guarantee an accepted attempt carries its batch, source, and
 * manifest lineage, so those stay required rather than optional.
 */
export interface StoredLastGood {
  attemptId: string;
  completedAt: string;
  /** When the batch was normalized: the instant its freshness was graded at ingest. */
  normalizedAt: string;
  /**
   * Oldest observation end the batch covers, with how that instant was established.
   * `unknown` means the ledger holds no anchor for a graded batch, so freshness cannot be
   * re-graded and must not be presented as current.
   */
  dataThrough: DataThroughCoverage;
  batchId: string;
  sourceId: string;
  sourceBatchId: string;
  availability: NormalizedProviderBatch["availability"];
  completeness: NormalizedProviderBatch["completeness"];
  freshness: NormalizedProviderBatch["freshness"];
  expectedInstrumentCount: number;
  acceptedInstrumentCount: number;
  normalizedBarCount: number;
  manifest: StoredManifestReference;
  findingCodes: ProviderBatchFindingCode[];
}

/** The most recent attempt for the stream regardless of outcome. */
export interface StoredLatestAttempt {
  attemptId: string;
  outcome: AttemptOutcome;
  completedAt: string;
  failureCode?: string;
  findingCodes: ProviderBatchFindingCode[];
}

export interface StoredIngestionState {
  streamId: string;
  lastGood?: StoredLastGood;
  latestAttempt?: StoredLatestAttempt;
}

/**
 * Raised when persisted ledger rows are structurally impossible, such as an accepted
 * attempt without its validation summary. Distinguishes invalid persisted state from a
 * transient storage outage so the route can answer 500 instead of a retryable 503.
 */
export class IngestionStateContractError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = "IngestionStateContractError";
  }
}

/**
 * Read-only projection of the ingestion ledger. Kept separate from the write-path
 * `IngestionLedger` so operator reads cannot advance or mutate persisted state.
 */
export interface IngestionStateReader {
  read(streamId: string): Promise<StoredIngestionState>;
}
