import { PROVIDER_BATCH_FINDING_CODES } from "../../../contracts/generated/typescript/contracts";
import type { ProviderBatchFindingCode } from "../../../contracts/generated/typescript/contracts";
import type {
  AttemptOutcome,
  DataThroughBasis,
  DataThroughCoverage,
  IngestionStateReader,
  StoredIngestionState,
  StoredLastGood,
  StoredLatestAttempt,
  StoredManifestReference,
} from "./ingestion-state-types";
import { IngestionStateContractError } from "./ingestion-state-types";
import { PersistenceError } from "./persistence-types";

interface LastGoodRow {
  attempt_id: string;
  completed_at: string;
  normalized_at: string | null;
  data_through_at: string | null;
  data_through_basis: DataThroughBasis | null;
  batch_id: string | null;
  source_id: string | null;
  source_batch_id: string | null;
  availability: StoredLastGood["availability"] | null;
  completeness: StoredLastGood["completeness"] | null;
  freshness: StoredLastGood["freshness"] | null;
  expected_instrument_count: number | null;
  accepted_instrument_count: number | null;
  normalized_bar_count: number | null;
  manifest_id: string | null;
  manifest_content_hash: string | null;
  manifest_byte_length: number | null;
  manifest_revision: number | null;
}

interface LatestAttemptRow {
  attempt_id: string;
  outcome: AttemptOutcome;
  completed_at: string;
  failure_code: string | null;
}

interface FindingRow {
  finding_code: ProviderBatchFindingCode;
}

const findingPriority = new Map<string, number>(
  PROVIDER_BATCH_FINDING_CODES.map((code, index) => [code, index]),
);

/** Orders findings by the repository's canonical severity priority for stable responses. */
function orderFindings(codes: ProviderBatchFindingCode[]): ProviderBatchFindingCode[] {
  return [...codes].sort(
    (left, right) =>
      (findingPriority.get(left) ?? Number.MAX_SAFE_INTEGER) -
      (findingPriority.get(right) ?? Number.MAX_SAFE_INTEGER),
  );
}

function manifestReference(row: LastGoodRow): StoredManifestReference {
  const { manifest_id, manifest_content_hash, manifest_byte_length, manifest_revision } = row;
  if (
    manifest_id === null ||
    manifest_content_hash === null ||
    manifest_byte_length === null ||
    manifest_revision === null
  ) {
    throw new IngestionStateContractError("accepted attempt has incomplete manifest lineage");
  }
  return {
    id: manifest_id,
    contentHash: manifest_content_hash,
    byteLength: manifest_byte_length,
    revision: manifest_revision,
  };
}

/**
 * A graded batch accepted before coverage existed has no anchor and no safe reconstruction,
 * so it is reported as unknown rather than failing the read or inventing an instant.
 */
function coverageOf(
  freshness: NonNullable<LastGoodRow["freshness"]>,
  at: string | null,
  basis: DataThroughBasis | null,
): DataThroughCoverage {
  if (freshness === "not_applicable") {
    return { basis: "not_applicable" };
  }
  if (at === null || basis === null) {
    return { basis: "unknown" };
  }
  return { basis, at };
}

function lastGood(row: LastGoodRow, findingCodes: ProviderBatchFindingCode[]): StoredLastGood {
  const {
    availability,
    completeness,
    freshness,
    expected_instrument_count,
    accepted_instrument_count,
    normalized_bar_count,
    normalized_at,
    data_through_at,
    data_through_basis,
    batch_id,
    source_id,
    source_batch_id,
  } = row;
  if (
    availability === null ||
    completeness === null ||
    freshness === null ||
    expected_instrument_count === null ||
    accepted_instrument_count === null ||
    normalized_bar_count === null
  ) {
    throw new IngestionStateContractError("accepted attempt has no validation summary");
  }
  if (
    batch_id === null ||
    source_id === null ||
    source_batch_id === null ||
    normalized_at === null
  ) {
    throw new IngestionStateContractError("accepted attempt has incomplete batch lineage");
  }

  return {
    attemptId: row.attempt_id,
    completedAt: row.completed_at,
    normalizedAt: normalized_at,
    dataThrough: coverageOf(freshness, data_through_at, data_through_basis),
    batchId: batch_id,
    sourceId: source_id,
    sourceBatchId: source_batch_id,
    availability,
    completeness,
    freshness,
    expectedInstrumentCount: expected_instrument_count,
    acceptedInstrumentCount: accepted_instrument_count,
    normalizedBarCount: normalized_bar_count,
    manifest: manifestReference(row),
    findingCodes: orderFindings(findingCodes),
  };
}

function latestAttempt(
  row: LatestAttemptRow,
  findingCodes: ProviderBatchFindingCode[],
): StoredLatestAttempt {
  return {
    attemptId: row.attempt_id,
    outcome: row.outcome,
    completedAt: row.completed_at,
    ...(row.failure_code === null ? {} : { failureCode: row.failure_code }),
    findingCodes: orderFindings(findingCodes),
  };
}

/**
 * Reads the retained last-good pointer and the most recent attempt without writing.
 * A failed or quarantined newer attempt is reported separately so it can never refresh
 * the last-good timestamp.
 */
export class D1IngestionStateReader implements IngestionStateReader {
  constructor(private readonly database: D1Database) {}

  async read(streamId: string): Promise<StoredIngestionState> {
    const [lastGoodRow, latestAttemptRow] = await this.query(streamId);
    const [lastGoodFindings, latestAttemptFindings] = await Promise.all([
      lastGoodRow === null ? Promise.resolve([]) : this.findings(lastGoodRow.attempt_id),
      latestAttemptRow === null ? Promise.resolve([]) : this.findings(latestAttemptRow.attempt_id),
    ]);

    return {
      streamId,
      ...(lastGoodRow === null ? {} : { lastGood: lastGood(lastGoodRow, lastGoodFindings) }),
      ...(latestAttemptRow === null
        ? {}
        : { latestAttempt: latestAttempt(latestAttemptRow, latestAttemptFindings) }),
    };
  }

  private async query(streamId: string): Promise<[LastGoodRow | null, LatestAttemptRow | null]> {
    let batched: D1Result<Record<string, unknown>>[];
    try {
      // Batched so both projections observe one consistent ledger snapshot: independent
      // reads could straddle a pointer advance and report a last-good newer than the
      // "latest" attempt.
      batched = await this.database.batch<Record<string, unknown>>([
        this.database
          .prepare(
            `SELECT accepted.attempt_id, accepted.completed_at, accepted.normalized_at,
                    coverage.data_through_at, coverage.data_through_basis,
                    accepted.batch_id,
                    accepted.source_id, accepted.source_batch_id, accepted.availability,
                    accepted.completeness, accepted.freshness, accepted.expected_instrument_count,
                    accepted.accepted_instrument_count, accepted.normalized_bar_count,
                    accepted.manifest_id, accepted.manifest_content_hash,
                    accepted.manifest_byte_length, accepted.manifest_revision
             FROM ingestion_current_pointers AS pointer
             JOIN ingestion_attempts AS accepted
               ON accepted.attempt_id = pointer.accepted_attempt_id
             LEFT JOIN ingestion_attempt_observations AS coverage
               ON coverage.attempt_id = accepted.attempt_id
             WHERE pointer.stream_id = ?`,
          )
          .bind(streamId),
        // `attempt_number` counts retries per idempotency key, so it is meaningless across
        // windows. On an identical completion instant a non-accepted attempt wins the tie so
        // a failure is never hidden behind an accepted one, then `attempt_id` keeps it stable.
        this.database
          .prepare(
            `SELECT attempt_id, outcome, completed_at, failure_code
             FROM ingestion_attempts
             WHERE stream_id = ?
             ORDER BY completed_at DESC,
                      CASE WHEN outcome = 'accepted' THEN 1 ELSE 0 END ASC,
                      attempt_id DESC
             LIMIT 1`,
          )
          .bind(streamId),
      ]);
    } catch {
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }

    const [pointer, latest] = batched;
    return [
      (pointer?.results[0] as LastGoodRow | undefined) ?? null,
      (latest?.results[0] as LatestAttemptRow | undefined) ?? null,
    ];
  }

  private async findings(attemptId: string): Promise<ProviderBatchFindingCode[]> {
    try {
      const { results } = await this.database
        .prepare(
          `SELECT finding_code FROM ingestion_attempt_findings
           WHERE attempt_id = ? ORDER BY finding_code`,
        )
        .bind(attemptId)
        .all<FindingRow>();
      return results.map((row) => row.finding_code);
    } catch {
      throw new PersistenceError("LEDGER_UNAVAILABLE", "retryable");
    }
  }
}
