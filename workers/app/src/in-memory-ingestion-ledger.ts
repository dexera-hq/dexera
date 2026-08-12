import type { IngestionLedger, LedgerCommit, StoredAttempt } from "./persistence-types";
import { PersistenceError } from "./persistence-types";

export class InMemoryIngestionLedger implements IngestionLedger {
  readonly attempts: StoredAttempt[] = [];
  readonly commits: LedgerCommit[] = [];
  readonly operationLog: string[];
  readonly pointers = new Map<string, string>();
  private failingCommitStatement?: number;
  private unavailable = false;

  constructor(operationLog: string[] = []) {
    this.operationLog = operationLog;
  }

  failCommitAt(statement: number): void {
    this.failingCommitStatement = statement;
  }

  setUnavailable(unavailable = true): void {
    this.unavailable = unavailable;
  }

  async findAttempt(
    idempotencyKey: string,
    attemptNumber: number,
  ): Promise<StoredAttempt | undefined> {
    await Promise.resolve();
    this.assertAvailable();
    return this.clone(
      this.attempts.find(
        (attempt) =>
          attempt.idempotencyKey === idempotencyKey && attempt.attemptNumber === attemptNumber,
      ),
    );
  }

  async findAcceptedByIdempotencyKey(idempotencyKey: string): Promise<StoredAttempt | undefined> {
    await Promise.resolve();
    this.assertAvailable();
    return this.clone(
      this.attempts.find(
        (attempt) => attempt.idempotencyKey === idempotencyKey && attempt.outcome === "accepted",
      ),
    );
  }

  async findAcceptedByManifestId(manifestId: string): Promise<StoredAttempt | undefined> {
    await Promise.resolve();
    this.assertAvailable();
    return this.clone(
      this.attempts.find(
        (attempt) => attempt.manifestId === manifestId && attempt.outcome === "accepted",
      ),
    );
  }

  async findLatestAcceptedBySourceBatchId(
    sourceBatchId: string,
  ): Promise<StoredAttempt | undefined> {
    await Promise.resolve();
    this.assertAvailable();
    const matches = this.attempts
      .filter(
        (attempt) => attempt.sourceBatchId === sourceBatchId && attempt.outcome === "accepted",
      )
      .sort((left, right) => (right.manifestRevision ?? 0) - (left.manifestRevision ?? 0));
    return this.clone(matches[0]);
  }

  async commit(commit: LedgerCommit): Promise<void> {
    await Promise.resolve();
    this.assertAvailable();
    const stagedAttempts = structuredClone(this.attempts);
    const stagedPointers = new Map(this.pointers);
    let statement = 1;
    this.operationLog.push("ledger:attempt");
    this.failAt(statement++);
    const attempt = commit.attempt;
    if (
      stagedAttempts.some(
        (stored) =>
          stored.attemptId === attempt.attemptId ||
          (stored.idempotencyKey === attempt.idempotencyKey &&
            stored.attemptNumber === attempt.attemptNumber),
      ) ||
      (attempt.outcome === "accepted" &&
        stagedAttempts.some(
          (stored) =>
            stored.outcome === "accepted" &&
            (stored.idempotencyKey === attempt.idempotencyKey ||
              stored.batchId === attempt.batchId ||
              stored.manifestId === attempt.manifest?.id ||
              (stored.sourceBatchId === attempt.sourceBatchId &&
                stored.manifestRevision === attempt.manifest?.revision) ||
              (attempt.manifest?.supersedes !== undefined &&
                stored.supersedesManifestId === attempt.manifest.supersedes)),
        ))
    ) {
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }
    if (attempt.outcome === "accepted" && attempt.manifest !== undefined) {
      const predecessor = attempt.manifest.supersedes;
      if (attempt.manifest.revision > 1) {
        const previous = stagedAttempts.find((stored) => stored.manifestId === predecessor);
        if (
          previous === undefined ||
          previous.sourceBatchId !== attempt.sourceBatchId ||
          previous.manifestRevision !== attempt.manifest.revision - 1
        ) {
          throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
        }
      }
    }
    const stored: StoredAttempt = {
      attemptId: attempt.attemptId,
      streamId: attempt.streamId,
      idempotencyKey: attempt.idempotencyKey,
      attemptNumber: attempt.attemptNumber,
      ...(attempt.sourceBatchId === undefined ? {} : { sourceBatchId: attempt.sourceBatchId }),
      ...(attempt.batchId === undefined ? {} : { batchId: attempt.batchId }),
      outcome: attempt.outcome,
      ...(attempt.manifest === undefined ? {} : { manifestId: attempt.manifest.id }),
      ...(attempt.manifestObject === undefined
        ? {}
        : { manifestObject: structuredClone(attempt.manifestObject) }),
      ...(attempt.manifest === undefined ? {} : { manifestRevision: attempt.manifest.revision }),
      ...(attempt.manifest?.supersedes === undefined
        ? {}
        : { supersedesManifestId: attempt.manifest.supersedes }),
      completedAt: attempt.completedAt,
    };
    stagedAttempts.push(stored);
    for (const finding of commit.findings) {
      this.operationLog.push(`ledger:finding:${finding.code}`);
      this.failAt(statement++);
    }
    if (commit.advancePointer) {
      this.operationLog.push("ledger:pointer");
      this.failAt(statement);
      if (attempt.outcome !== "accepted") {
        throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
      }
      stagedPointers.set(attempt.streamId, attempt.attemptId);
    }
    this.attempts.splice(0, this.attempts.length, ...stagedAttempts);
    this.pointers.clear();
    for (const [streamId, attemptId] of stagedPointers) {
      this.pointers.set(streamId, attemptId);
    }
    this.commits.push(structuredClone(commit));
    this.failingCommitStatement = undefined;
  }

  private failAt(statement: number): void {
    if (this.failingCommitStatement === statement) {
      this.failingCommitStatement = undefined;
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }
  }

  private assertAvailable(): void {
    if (this.unavailable) {
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }
  }

  private clone(attempt: StoredAttempt | undefined): StoredAttempt | undefined {
    return attempt === undefined ? undefined : structuredClone(attempt);
  }
}
