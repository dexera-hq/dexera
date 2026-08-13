import type {
  BatchManifest,
  NormalizedProviderBatch,
  R2ObjectReference,
} from "../../../contracts/generated/typescript/contracts";
import { SCHEMA_VERSION } from "../../../contracts/generated/typescript/contracts";
import type {
  LedgerAttempt,
  LedgerFinding,
  LedgerValidationSummary,
  PersistBatchRequest,
  PersistBatchResult,
  PersistenceFailureCode,
  StoredAttempt,
} from "./persistence-types";
import { PersistenceError } from "./persistence-types";
import { ONE_MINUTE_MS } from "./provider-batch-constants";
import { deriveManifestId } from "./storage-identity";

export interface PersistenceBundle {
  manifest: BatchManifest;
  manifestBytes: Uint8Array;
  manifestObject: R2ObjectReference;
  normalizedBytes: Uint8Array;
  sourceBytes: Uint8Array;
}

export interface LoadedManifest {
  attempt: StoredAttempt;
  manifest: BatchManifest;
}

function validationSummary(batch: NormalizedProviderBatch): LedgerValidationSummary {
  return {
    status: batch.validation,
    availability: batch.availability,
    completeness: batch.completeness,
    freshness: batch.freshness,
    expectedInstrumentCount: batch.expected_instruments.length,
    acceptedInstrumentCount: batch.instruments.filter((series) => series.bars.length > 0).length,
    normalizedBarCount: batch.instruments.reduce((count, series) => count + series.bars.length, 0),
  };
}

export function aggregateFindings(batch: NormalizedProviderBatch): LedgerFinding[] {
  const counts = new Map<LedgerFinding["code"], number>();
  for (const finding of batch.findings) {
    counts.set(finding.code, (counts.get(finding.code) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([code, occurrenceCount]) => ({ code, occurrenceCount }));
}

export function asPersistenceError(
  error: unknown,
  fallbackCode: "LEDGER_UNAVAILABLE" | "OBJECT_STORE_UNAVAILABLE",
): PersistenceError {
  return error instanceof PersistenceError
    ? error
    : new PersistenceError(fallbackCode, "retryable");
}

export function assertRequest(request: PersistBatchRequest): void {
  if (
    request.attemptId.trim().length === 0 ||
    request.streamId.trim().length === 0 ||
    request.idempotencyKey.trim().length === 0 ||
    !Number.isInteger(request.attemptNumber) ||
    request.attemptNumber < 1
  ) {
    throw new PersistenceError("VALIDATION_INVALID", "permanent");
  }
}

export function safeTimestamp(startedAt: string, value: Date): string {
  const completedAt = value.toISOString();
  return completedAt < startedAt ? startedAt : completedAt;
}

export function acceptedIdentityMatches(
  existing: StoredAttempt,
  bundle: PersistenceBundle,
  streamId: string,
): boolean {
  return (
    existing.streamId === streamId &&
    existing.sourceBatchId === bundle.manifest.source_batch_id &&
    existing.batchId === bundle.manifest.normalized.batch_id &&
    existing.manifestId === bundle.manifest.id &&
    existing.manifestObject?.id === bundle.manifestObject.id
  );
}

export function createLedgerAttempt(
  request: PersistBatchRequest,
  startedAt: string,
  completedAt: string,
  outcome: LedgerAttempt["outcome"],
  bundle?: PersistenceBundle,
  failureCode?: PersistenceFailureCode,
): LedgerAttempt {
  const coveredThrough = bundle === undefined ? undefined : dataThroughAt(request.batch);
  return {
    attemptId: request.attemptId,
    schemaVersion: SCHEMA_VERSION,
    streamId: request.streamId,
    idempotencyKey: request.idempotencyKey,
    attemptNumber: request.attemptNumber,
    sourceId: request.batch.source.source_id,
    sourceBatchId: request.batch.source.source_batch_id,
    batchId: request.batch.id,
    outcome,
    validation: validationSummary(request.batch),
    ...(failureCode === undefined ? {} : { failureCode }),
    startedAt,
    completedAt,
    ...(bundle === undefined
      ? {}
      : {
          normalizedAt: request.batch.normalized_at,
          ...(coveredThrough === undefined ? {} : { dataThroughAt: coveredThrough }),
          manifest: bundle.manifest,
          manifestObject: bundle.manifestObject,
        }),
  };
}

/**
 * The oldest observation end across the instruments that carry bars: the instant through
 * which every covered instrument has data. Normalization grades batch freshness from this
 * same anchor by taking the worst instrument, so persisting it lets freshness be re-graded
 * later against the observations instead of against ingestion timing.
 *
 * Undefined when no instrument carries bars, which is exactly when batch freshness is
 * `not_applicable`.
 */
export function dataThroughAt(batch: NormalizedProviderBatch): string | undefined {
  let oldest: string | undefined;
  for (const series of batch.instruments) {
    const last = series.bars.at(-1);
    if (last === undefined) {
      continue;
    }
    const end = new Date(new Date(last.observed_at).getTime() + ONE_MINUTE_MS).toISOString();
    if (oldest === undefined || end < oldest) {
      oldest = end;
    }
  }
  return oldest;
}

export function acceptedResult(
  attempt: StoredAttempt,
  disposition: "persisted" | "replayed",
): PersistBatchResult {
  if (attempt.manifestId === undefined || attempt.manifestObject === undefined) {
    return {
      status: "failed",
      code: "LEDGER_UNAVAILABLE",
      retryability: "retryable",
      attemptId: attempt.attemptId,
    };
  }
  return {
    status: "accepted",
    disposition,
    attemptId: attempt.attemptId,
    manifestId: attempt.manifestId,
    manifestObjectId: attempt.manifestObject.id,
  };
}

export function failedResult(
  request: PersistBatchRequest,
  code: PersistenceFailureCode,
  retryability: "permanent" | "retryable",
): PersistBatchResult {
  return { status: "failed", code, retryability, attemptId: request.attemptId };
}

function isBatchManifest(value: unknown): value is BatchManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const manifest = value as Record<string, unknown>;
  return (
    typeof manifest.id === "string" &&
    manifest.schema_version === SCHEMA_VERSION &&
    manifest.layout_version === "v1" &&
    typeof manifest.source_batch_id === "string" &&
    typeof manifest.revision === "number" &&
    Number.isInteger(manifest.revision) &&
    manifest.revision >= 1 &&
    typeof manifest.created_at === "string" &&
    typeof manifest.source === "object" &&
    manifest.source !== null &&
    !Array.isArray(manifest.source) &&
    typeof manifest.normalized === "object" &&
    manifest.normalized !== null &&
    !Array.isArray(manifest.normalized)
  );
}

export async function decodeManifest(
  bytes: Uint8Array,
  expectedId: string,
): Promise<BatchManifest> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new PersistenceError("HASH_MISMATCH", "permanent");
  }
  if (!isBatchManifest(decoded) || decoded.id !== expectedId) {
    throw new PersistenceError("SUPERSESSION_INVALID", "permanent");
  }
  const identity = structuredClone(decoded) as Record<string, unknown>;
  delete identity.id;
  if ((await deriveManifestId(identity as unknown as Omit<BatchManifest, "id">)) !== decoded.id) {
    throw new PersistenceError("HASH_MISMATCH", "permanent");
  }
  return decoded;
}
