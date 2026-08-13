import type {
  BatchManifest,
  NormalizedProviderBatch,
  ProviderBatchFindingCode,
  R2ObjectReference,
  RetentionState,
} from "../../../contracts/generated/typescript/contracts";

export type PersistenceFailureCode =
  | "HASH_MISMATCH"
  | "IDEMPOTENCY_CONFLICT"
  | "IMMUTABLE_OVERWRITE"
  | "LEDGER_UNAVAILABLE"
  | "OBJECT_STORE_UNAVAILABLE"
  | "RAW_STORAGE_PROHIBITED"
  | "SUPERSESSION_INVALID"
  | "VALIDATION_INVALID";

export type Retryability = "permanent" | "retryable";

export class PersistenceError extends Error {
  readonly code: PersistenceFailureCode;
  readonly retryability: Retryability;

  constructor(code: PersistenceFailureCode, retryability: Retryability) {
    super(code);
    this.name = "PersistenceError";
    this.code = code;
    this.retryability = retryability;
  }
}

interface SourceRepresentationBase {
  bytes: Uint8Array;
  contentType: string;
  createdAt: string;
  encoding: R2ObjectReference["encoding"];
  retention: RetentionState;
}

export type SourceRepresentationInput =
  | (SourceRepresentationBase & { representation: "raw_payload" })
  | (SourceRepresentationBase & {
      representation: "audit_record";
      auditProfileId: string;
    });

export interface PersistBatchRequest {
  attemptId: string;
  streamId: string;
  idempotencyKey: string;
  attemptNumber: number;
  batch: NormalizedProviderBatch;
  source?: SourceRepresentationInput;
  correction?: { supersedesManifestId: string };
}

export type PersistBatchResult =
  | {
      status: "accepted";
      disposition: "persisted" | "replayed";
      attemptId: string;
      manifestId: string;
      manifestObjectId: string;
    }
  | {
      status: "quarantined" | "rejected";
      disposition: "recorded" | "replayed";
      retryability: "permanent";
      attemptId: string;
    }
  | {
      status: "failed";
      code: PersistenceFailureCode;
      retryability: Retryability;
      attemptId: string;
    };

export interface ImmutableObjectWrite {
  reference: R2ObjectReference;
  bytes: Uint8Array;
}

export type ImmutableObjectReference = Pick<
  R2ObjectReference,
  "byte_length" | "content_hash" | "id" | "key"
>;

export interface ImmutableObjectStore {
  write(write: ImmutableObjectWrite): Promise<"created" | "matched">;
  read(reference: ImmutableObjectReference): Promise<Uint8Array | undefined>;
}

export interface LedgerValidationSummary {
  status: NormalizedProviderBatch["validation"];
  availability: NormalizedProviderBatch["availability"];
  completeness: NormalizedProviderBatch["completeness"];
  freshness: NormalizedProviderBatch["freshness"];
  expectedInstrumentCount: number;
  acceptedInstrumentCount: number;
  normalizedBarCount: number;
}

export interface LedgerAttempt {
  attemptId: string;
  schemaVersion: "1.0.0";
  streamId: string;
  idempotencyKey: string;
  attemptNumber: number;
  sourceId?: string;
  sourceBatchId?: string;
  batchId?: string;
  outcome: "accepted" | "failed" | "quarantined" | "rejected";
  validation?: LedgerValidationSummary;
  failureCode?: PersistenceFailureCode;
  startedAt: string;
  completedAt: string;
  normalizedAt?: string;
  /** Oldest observation end the accepted batch covers; absent when it carries no bars. */
  dataThroughAt?: string;
  manifest?: BatchManifest;
  manifestObject?: R2ObjectReference;
}

export interface LedgerFinding {
  code: ProviderBatchFindingCode;
  occurrenceCount: number;
}

export interface LedgerCommit {
  attempt: LedgerAttempt;
  findings: LedgerFinding[];
  advancePointer: boolean;
}

export interface StoredAttempt {
  attemptId: string;
  streamId: string;
  idempotencyKey: string;
  attemptNumber: number;
  sourceBatchId?: string;
  batchId?: string;
  outcome: LedgerAttempt["outcome"];
  manifestId?: string;
  manifestObject?: ImmutableObjectReference;
  manifestRevision?: number;
  supersedesManifestId?: string;
  completedAt: string;
}

export interface IngestionLedger {
  findAttempt(idempotencyKey: string, attemptNumber: number): Promise<StoredAttempt | undefined>;
  findAcceptedByIdempotencyKey(idempotencyKey: string): Promise<StoredAttempt | undefined>;
  findAcceptedByManifestId(manifestId: string): Promise<StoredAttempt | undefined>;
  findLatestAcceptedBySourceBatchId(sourceBatchId: string): Promise<StoredAttempt | undefined>;
  commit(commit: LedgerCommit): Promise<void>;
}
