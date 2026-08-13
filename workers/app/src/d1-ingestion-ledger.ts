import type { R2ObjectReference } from "../../../contracts/generated/typescript/contracts";
import type {
  ImmutableObjectReference,
  IngestionLedger,
  LedgerAttempt,
  LedgerCommit,
  StoredAttempt,
} from "./persistence-types";
import { PersistenceError } from "./persistence-types";

interface StoredAttemptRow {
  attempt_id: string;
  stream_id: string;
  idempotency_key: string;
  attempt_number: number;
  source_batch_id: string | null;
  batch_id: string | null;
  outcome: LedgerAttempt["outcome"];
  completed_at: string;
  manifest_id: string | null;
  manifest_object_id: string | null;
  manifest_schema_version: "1.0.0" | null;
  manifest_layout_version: "v1" | null;
  manifest_key: string | null;
  manifest_content_hash: string | null;
  manifest_content_type: string | null;
  manifest_encoding: R2ObjectReference["encoding"] | null;
  manifest_byte_length: number | null;
  manifest_revision: number | null;
  manifest_created_at: string | null;
  supersedes_manifest_id: string | null;
  source_id: string | null;
}

const STORED_ATTEMPT_COLUMNS = `
  attempt_id, stream_id, idempotency_key, attempt_number, source_id, source_batch_id,
  batch_id, outcome, completed_at, manifest_id, manifest_object_id, manifest_schema_version,
  manifest_layout_version, manifest_key, manifest_content_hash, manifest_content_type,
  manifest_encoding, manifest_byte_length, manifest_revision, manifest_created_at,
  supersedes_manifest_id
`;

function storedAttempt(row: StoredAttemptRow | null): StoredAttempt | undefined {
  if (row === null) {
    return undefined;
  }
  let manifestObject: ImmutableObjectReference | undefined;
  if (row.manifest_id !== null) {
    const { manifest_object_id, manifest_key, manifest_byte_length, manifest_content_hash } = row;
    if (
      manifest_object_id === null ||
      manifest_key === null ||
      manifest_byte_length === null ||
      manifest_content_hash === null
    ) {
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }
    manifestObject = {
      id: manifest_object_id,
      key: manifest_key,
      byte_length: manifest_byte_length,
      content_hash: manifest_content_hash,
    };
  }
  return {
    attemptId: row.attempt_id,
    streamId: row.stream_id,
    idempotencyKey: row.idempotency_key,
    attemptNumber: row.attempt_number,
    ...(row.source_batch_id === null ? {} : { sourceBatchId: row.source_batch_id }),
    ...(row.batch_id === null ? {} : { batchId: row.batch_id }),
    outcome: row.outcome,
    ...(row.manifest_id === null ? {} : { manifestId: row.manifest_id }),
    ...(manifestObject === undefined ? {} : { manifestObject }),
    ...(row.manifest_revision === null ? {} : { manifestRevision: row.manifest_revision }),
    ...(row.supersedes_manifest_id === null
      ? {}
      : { supersedesManifestId: row.supersedes_manifest_id }),
    completedAt: row.completed_at,
  };
}

function nullable(value: unknown): unknown {
  return value === undefined ? null : value;
}

export class D1IngestionLedger implements IngestionLedger {
  constructor(private readonly database: D1Database) {}

  async findAttempt(
    idempotencyKey: string,
    attemptNumber: number,
  ): Promise<StoredAttempt | undefined> {
    return this.first(
      `SELECT ${STORED_ATTEMPT_COLUMNS} FROM ingestion_attempts
       WHERE idempotency_key = ? AND attempt_number = ?`,
      idempotencyKey,
      attemptNumber,
    );
  }

  async findAcceptedByIdempotencyKey(idempotencyKey: string): Promise<StoredAttempt | undefined> {
    return this.first(
      `SELECT ${STORED_ATTEMPT_COLUMNS} FROM ingestion_attempts
       WHERE idempotency_key = ? AND outcome = 'accepted'`,
      idempotencyKey,
    );
  }

  async findAcceptedByManifestId(manifestId: string): Promise<StoredAttempt | undefined> {
    return this.first(
      `SELECT ${STORED_ATTEMPT_COLUMNS} FROM ingestion_attempts
       WHERE manifest_id = ? AND outcome = 'accepted'`,
      manifestId,
    );
  }

  async findLatestAcceptedBySourceBatchId(
    sourceBatchId: string,
  ): Promise<StoredAttempt | undefined> {
    return this.first(
      `SELECT ${STORED_ATTEMPT_COLUMNS} FROM ingestion_attempts
       WHERE source_batch_id = ? AND outcome = 'accepted'
       ORDER BY manifest_revision DESC LIMIT 1`,
      sourceBatchId,
    );
  }

  async commit(commit: LedgerCommit): Promise<void> {
    const attempt = commit.attempt;
    const validation = attempt.validation;
    const manifest = attempt.manifest;
    const manifestObject = attempt.manifestObject;
    const statements: D1PreparedStatement[] = [
      this.database
        .prepare(
          `INSERT INTO ingestion_attempts (
            attempt_id, schema_version, stream_id, idempotency_key, attempt_number,
            source_id, source_batch_id, batch_id, outcome, validation_status,
            availability, completeness, freshness, expected_instrument_count,
            accepted_instrument_count, normalized_bar_count, failure_code, started_at,
            completed_at, normalized_at, manifest_id, manifest_object_id,
            manifest_schema_version, manifest_layout_version, manifest_key,
            manifest_content_hash, manifest_content_type, manifest_encoding,
            manifest_byte_length, manifest_revision, manifest_created_at,
            supersedes_manifest_id
          ) VALUES (${Array.from({ length: 32 }, () => "?").join(", ")})`,
        )
        .bind(
          attempt.attemptId,
          attempt.schemaVersion,
          attempt.streamId,
          attempt.idempotencyKey,
          attempt.attemptNumber,
          nullable(attempt.sourceId),
          nullable(attempt.sourceBatchId),
          nullable(attempt.batchId),
          attempt.outcome,
          nullable(validation?.status),
          nullable(validation?.availability),
          nullable(validation?.completeness),
          nullable(validation?.freshness),
          nullable(validation?.expectedInstrumentCount),
          nullable(validation?.acceptedInstrumentCount),
          nullable(validation?.normalizedBarCount),
          nullable(attempt.failureCode),
          attempt.startedAt,
          attempt.completedAt,
          nullable(attempt.normalizedAt),
          nullable(manifest?.id),
          nullable(manifestObject?.id),
          nullable(manifestObject?.schema_version),
          nullable(manifestObject?.layout_version),
          nullable(manifestObject?.key),
          nullable(manifestObject?.content_hash),
          nullable(manifestObject?.content_type),
          nullable(manifestObject?.encoding),
          nullable(manifestObject?.byte_length),
          nullable(manifest?.revision),
          nullable(manifest?.created_at),
          nullable(manifest?.supersedes),
        ),
      ...(attempt.dataThroughAt === undefined
        ? []
        : [
            this.database
              .prepare(
                `INSERT INTO ingestion_attempt_observations
                  (attempt_id, schema_version, data_through_at, data_through_basis)
                 VALUES (?, ?, ?, 'observed')`,
              )
              .bind(attempt.attemptId, attempt.schemaVersion, attempt.dataThroughAt),
          ]),
      ...commit.findings.map((finding) =>
        this.database
          .prepare(
            `INSERT INTO ingestion_attempt_findings
              (attempt_id, schema_version, finding_code, occurrence_count)
             VALUES (?, ?, ?, ?)`,
          )
          .bind(attempt.attemptId, attempt.schemaVersion, finding.code, finding.occurrenceCount),
      ),
    ];
    if (commit.advancePointer) {
      statements.push(
        this.database
          .prepare(
            `INSERT INTO ingestion_current_pointers
              (stream_id, schema_version, accepted_attempt_id, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(stream_id) DO UPDATE SET
               accepted_attempt_id = excluded.accepted_attempt_id,
               updated_at = excluded.updated_at`,
          )
          .bind(attempt.streamId, attempt.schemaVersion, attempt.attemptId, attempt.completedAt),
      );
    }
    try {
      await this.database.batch(statements);
    } catch {
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }
  }

  private async first(query: string, ...bindings: unknown[]): Promise<StoredAttempt | undefined> {
    try {
      const row = await this.database
        .prepare(query)
        .bind(...bindings)
        .first<StoredAttemptRow>();
      return storedAttempt(row);
    } catch {
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }
  }
}
