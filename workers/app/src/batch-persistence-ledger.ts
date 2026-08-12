import {
  aggregateFindings,
  asPersistenceError,
  createLedgerAttempt,
  safeTimestamp,
} from "./batch-persistence-support";
import type {
  IngestionLedger,
  PersistBatchRequest,
  PersistBatchResult,
  StoredAttempt,
} from "./persistence-types";
import { PersistenceError } from "./persistence-types";

async function findAccepted(
  ledger: IngestionLedger,
  idempotencyKey: string,
): Promise<StoredAttempt | undefined> {
  try {
    return await ledger.findAcceptedByIdempotencyKey(idempotencyKey);
  } catch (error) {
    throw asPersistenceError(error, "LEDGER_UNAVAILABLE");
  }
}

export async function persistValidationOutcome(
  ledger: IngestionLedger,
  request: PersistBatchRequest,
  startedAt: string,
  now: () => Date,
): Promise<PersistBatchResult> {
  const status = request.batch.validation;
  if (status === "accepted") {
    throw new PersistenceError("VALIDATION_INVALID", "permanent");
  }
  if ((await findAccepted(ledger, request.idempotencyKey)) !== undefined) {
    throw new PersistenceError("IDEMPOTENCY_CONFLICT", "permanent");
  }

  let existing: StoredAttempt | undefined;
  try {
    existing = await ledger.findAttempt(request.idempotencyKey, request.attemptNumber);
  } catch (error) {
    throw asPersistenceError(error, "LEDGER_UNAVAILABLE");
  }
  if (existing !== undefined) {
    if (
      existing.outcome !== status ||
      existing.attemptId !== request.attemptId ||
      existing.streamId !== request.streamId ||
      existing.batchId !== request.batch.id
    ) {
      throw new PersistenceError("IDEMPOTENCY_CONFLICT", "permanent");
    }
    return {
      status,
      disposition: "replayed",
      retryability: "permanent",
      attemptId: existing.attemptId,
    };
  }

  const attempt = createLedgerAttempt(request, startedAt, safeTimestamp(startedAt, now()), status);
  try {
    await ledger.commit({
      attempt,
      findings: aggregateFindings(request.batch),
      advancePointer: false,
    });
  } catch {
    try {
      const raced = await ledger.findAttempt(request.idempotencyKey, request.attemptNumber);
      if (
        raced?.outcome === status &&
        raced.attemptId === request.attemptId &&
        raced.batchId === request.batch.id
      ) {
        return {
          status,
          disposition: "replayed",
          retryability: "permanent",
          attemptId: raced.attemptId,
        };
      }
    } catch {
      // The safe ledger-unavailable result below covers failed reconciliation reads.
    }
    throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
  }
  return {
    status,
    disposition: "recorded",
    retryability: "permanent",
    attemptId: request.attemptId,
  };
}

export async function recordFailure(
  ledger: IngestionLedger,
  request: PersistBatchRequest,
  startedAt: string,
  now: () => Date,
  error: PersistenceError,
): Promise<void> {
  try {
    const existing = await ledger.findAttempt(request.idempotencyKey, request.attemptNumber);
    if (existing !== undefined) {
      return;
    }
    await ledger.commit({
      attempt: createLedgerAttempt(
        request,
        startedAt,
        safeTimestamp(startedAt, now()),
        "failed",
        undefined,
        error.code,
      ),
      findings: aggregateFindings(request.batch),
      advancePointer: false,
    });
  } catch {
    // The returned failure remains safe and actionable even if its audit row cannot be recorded.
  }
}
