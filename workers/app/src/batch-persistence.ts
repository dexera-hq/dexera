import type { R2ObjectReference } from "../../../contracts/generated/typescript/contracts";
import { createPersistenceBundle } from "./batch-manifest-builder";
import { persistValidationOutcome, recordFailure } from "./batch-persistence-ledger";
import {
  acceptedIdentityMatches,
  acceptedResult,
  aggregateFindings,
  asPersistenceError,
  assertRequest,
  createLedgerAttempt,
  decodeManifest,
  failedResult,
  type LoadedManifest,
  safeTimestamp,
} from "./batch-persistence-support";
import type {
  ImmutableObjectReference,
  ImmutableObjectStore,
  IngestionLedger,
  PersistBatchRequest,
  PersistBatchResult,
  StoredAttempt,
} from "./persistence-types";
import { PersistenceError } from "./persistence-types";
import { verifyBytes } from "./storage-identity";

export interface BatchPersistenceServiceOptions {
  now?: () => Date;
}

export class BatchPersistenceService {
  private readonly now: () => Date;

  constructor(
    private readonly objects: ImmutableObjectStore,
    private readonly ledger: IngestionLedger,
    options: BatchPersistenceServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

  async persist(request: PersistBatchRequest): Promise<PersistBatchResult> {
    const startedAt = this.now().toISOString();
    try {
      assertRequest(request);
      if (request.batch.validation !== "accepted") {
        return await persistValidationOutcome(this.ledger, request, startedAt, this.now);
      }
      if (request.source === undefined) {
        throw new PersistenceError("VALIDATION_INVALID", "permanent");
      }

      const predecessor = await this.resolvePredecessor(request);
      const bundle = await createPersistenceBundle(
        request.batch,
        request.source,
        predecessor?.manifest,
      );
      const accepted = await this.findAccepted(request.idempotencyKey);
      if (accepted !== undefined) {
        if (!acceptedIdentityMatches(accepted, bundle, request.streamId)) {
          throw new PersistenceError("IDEMPOTENCY_CONFLICT", "permanent");
        }
        return acceptedResult(accepted, "replayed");
      }
      await this.assertCurrentLineage(request, predecessor);

      await this.writeObject({
        reference: bundle.manifest.source.object,
        bytes: bundle.sourceBytes,
      });
      await this.writeObject({
        reference: bundle.manifest.normalized.object,
        bytes: bundle.normalizedBytes,
      });
      await this.writeObject({ reference: bundle.manifestObject, bytes: bundle.manifestBytes });

      const attempt = createLedgerAttempt(
        request,
        startedAt,
        safeTimestamp(startedAt, this.now()),
        "accepted",
        bundle,
      );
      try {
        await this.ledger.commit({
          attempt,
          findings: aggregateFindings(request.batch),
          advancePointer: true,
        });
      } catch {
        const raced = await this.findAcceptedAfterCommitFailure(request.idempotencyKey);
        if (raced !== undefined) {
          if (!acceptedIdentityMatches(raced, bundle, request.streamId)) {
            return failedResult(request, "IDEMPOTENCY_CONFLICT", "permanent");
          }
          return acceptedResult(raced, "replayed");
        }
        return failedResult(request, "LEDGER_UNAVAILABLE", "retryable");
      }
      return {
        status: "accepted",
        disposition: "persisted",
        attemptId: request.attemptId,
        manifestId: bundle.manifest.id,
        manifestObjectId: bundle.manifestObject.id,
      };
    } catch (error) {
      const failure = asPersistenceError(error, "OBJECT_STORE_UNAVAILABLE");
      if (failure.code !== "LEDGER_UNAVAILABLE") {
        await recordFailure(this.ledger, request, startedAt, this.now, failure);
      }
      return failedResult(request, failure.code, failure.retryability);
    }
  }

  private async resolvePredecessor(
    request: PersistBatchRequest,
  ): Promise<LoadedManifest | undefined> {
    const manifestId = request.correction?.supersedesManifestId;
    if (manifestId === undefined) {
      return undefined;
    }
    let attempt: StoredAttempt | undefined;
    try {
      attempt = await this.ledger.findAcceptedByManifestId(manifestId);
    } catch (error) {
      throw asPersistenceError(error, "LEDGER_UNAVAILABLE");
    }
    if (
      attempt?.streamId !== request.streamId ||
      attempt.sourceBatchId !== request.batch.source.source_batch_id ||
      attempt.manifestObject === undefined
    ) {
      throw new PersistenceError("SUPERSESSION_INVALID", "permanent");
    }
    const bytes = await this.readObject(attempt.manifestObject);
    if (bytes === undefined) {
      throw new PersistenceError("SUPERSESSION_INVALID", "permanent");
    }
    await verifyBytes(attempt.manifestObject, bytes);
    return { attempt, manifest: await decodeManifest(bytes, manifestId) };
  }

  private async assertCurrentLineage(
    request: PersistBatchRequest,
    predecessor: LoadedManifest | undefined,
  ): Promise<void> {
    let latest: StoredAttempt | undefined;
    try {
      latest = await this.ledger.findLatestAcceptedBySourceBatchId(
        request.batch.source.source_batch_id,
      );
    } catch (error) {
      throw asPersistenceError(error, "LEDGER_UNAVAILABLE");
    }
    if (
      (predecessor === undefined && latest !== undefined) ||
      (predecessor !== undefined && latest?.manifestId !== predecessor.manifest.id)
    ) {
      throw new PersistenceError("SUPERSESSION_INVALID", "permanent");
    }
  }

  private async findAccepted(idempotencyKey: string): Promise<StoredAttempt | undefined> {
    try {
      return await this.ledger.findAcceptedByIdempotencyKey(idempotencyKey);
    } catch (error) {
      throw asPersistenceError(error, "LEDGER_UNAVAILABLE");
    }
  }

  private async findAcceptedAfterCommitFailure(
    idempotencyKey: string,
  ): Promise<StoredAttempt | undefined> {
    try {
      return await this.ledger.findAcceptedByIdempotencyKey(idempotencyKey);
    } catch {
      return undefined;
    }
  }

  private async writeObject(write: {
    reference: R2ObjectReference;
    bytes: Uint8Array;
  }): Promise<void> {
    await verifyBytes(write.reference, write.bytes);
    try {
      await this.objects.write(write);
    } catch (error) {
      throw asPersistenceError(error, "OBJECT_STORE_UNAVAILABLE");
    }
  }

  private async readObject(reference: ImmutableObjectReference): Promise<Uint8Array | undefined> {
    try {
      const bytes = await this.objects.read(reference);
      if (bytes !== undefined) {
        await verifyBytes(reference, bytes);
      }
      return bytes;
    } catch (error) {
      throw asPersistenceError(error, "OBJECT_STORE_UNAVAILABLE");
    }
  }
}

export type {
  ImmutableObjectStore,
  IngestionLedger,
  PersistBatchRequest,
  PersistBatchResult,
  SourceRepresentationInput,
} from "./persistence-types";
export { PersistenceError } from "./persistence-types";
