import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeEach, describe, expect, inject, it } from "vitest";
import type {
  IngestionState,
  NormalizedProviderBatch,
} from "../../../contracts/generated/typescript/contracts";
import completeFixture from "../../../fixtures/provider/v1/normalized-batch-complete.json";
import { BatchPersistenceService } from "../src/batch-persistence";
import { D1IngestionLedger, R2ImmutableObjectStore } from "../src/cloudflare-persistence";
import { D1IngestionStateReader } from "../src/d1-ingestion-state-reader";
import { handleRequest } from "../src/index";
import { INGESTION_STREAM_ID } from "../src/ingestion-state";
import type { PersistBatchRequest, SourceRepresentationInput } from "../src/persistence-types";

declare module "vitest" {
  export interface ProvidedContext {
    d1Migrations: D1Migration[];
  }
}

const complete = completeFixture as NormalizedProviderBatch;
const encoder = new TextEncoder();
// The fixture normalizes at 08:03:30, so the batch is accepted just after and read
// inside the catalog's 120s fresh window.
const ACCEPTED_AT = "2026-08-12T08:03:40.000Z";

function source(): SourceRepresentationInput {
  return {
    representation: "raw_payload",
    bytes: encoder.encode('{"fixture":"licensed-safe-ingestion-state-v1"}'),
    contentType: "application/json",
    createdAt: complete.source.received_at,
    encoding: "identity",
    retention: { schema_version: "1.0.0", state: "indefinite" },
  };
}

function request(overrides: Partial<PersistBatchRequest> = {}): PersistBatchRequest {
  return {
    attemptId: "attempt:state:1",
    streamId: INGESTION_STREAM_ID,
    idempotencyKey: "ingest-universe:state:1",
    attemptNumber: 1,
    batch: structuredClone(complete),
    source: source(),
    ...overrides,
  };
}

async function persistAccepted(): Promise<void> {
  const persistence = new BatchPersistenceService(
    new R2ImmutableObjectStore(env.RAW_DATA),
    new D1IngestionLedger(env.DB),
    { now: () => new Date(ACCEPTED_AT) },
  );
  await expect(persistence.persist(request())).resolves.toMatchObject({ status: "accepted" });
}

/**
 * Inserts a non-accepted attempt the way the write path records one. Ledger CHECK
 * constraints tie `outcome` to `validation_status`, so quarantined and rejected attempts
 * carry a validation summary while failed attempts carry a failure code instead.
 */
async function insertAttempt(values: {
  attemptId: string;
  outcome: "failed" | "quarantined" | "rejected";
  completedAt: string;
  failureCode?: string;
}): Promise<void> {
  const graded = values.outcome !== "failed";
  await env.DB.prepare(
    `INSERT INTO ingestion_attempts (
      attempt_id, schema_version, stream_id, idempotency_key, attempt_number, outcome,
      failure_code, started_at, completed_at, validation_status, availability, completeness,
      freshness, expected_instrument_count, accepted_instrument_count, normalized_bar_count
    ) VALUES (?, '1.0.0', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      values.attemptId,
      INGESTION_STREAM_ID,
      `ingest-universe:${values.attemptId}`,
      9,
      values.outcome,
      values.outcome === "failed" ? (values.failureCode ?? "LEDGER_UNAVAILABLE") : null,
      values.completedAt,
      values.completedAt,
      graded ? values.outcome : null,
      graded ? "unavailable" : null,
      graded ? "empty" : null,
      graded ? "not_applicable" : null,
      graded ? 1 : null,
      graded ? 0 : null,
      graded ? 0 : null,
    )
    .run();
}

async function readState(observedAt = "2026-08-12T08:04:30.000Z"): Promise<IngestionState> {
  const response = await handleRequest(
    new Request("https://dexera.invalid/api/v1/ingestion-state"),
    env,
    { now: () => new Date(observedAt) },
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  return response.json();
}

describe("ingestion state route over local D1", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB, inject("d1Migrations"));
  });

  it("reports no history before any ingestion attempt", async () => {
    const state = await readState();
    expect(state).toEqual({
      schema_version: "1.0.0",
      stream_id: INGESTION_STREAM_ID,
      observed_at: "2026-08-12T08:04:30.000Z",
      state: "no_history",
      degraded_reasons: [],
    });
  });

  it("projects the persisted last-good pointer with contract-safe manifest lineage", async () => {
    await persistAccepted();
    const state = await readState();

    expect(state.state).toBe("ready");
    expect(state.degraded_reasons).toEqual([]);
    expect(state.last_good).toMatchObject({
      attempt_id: "attempt:state:1",
      completed_at: ACCEPTED_AT,
      availability: "available",
      completeness: "complete",
    });
    expect(state.last_good?.manifest.id).toMatch(/^manifest:sha256:[a-f0-9]{64}$/);
    expect(state.last_good?.manifest.content_hash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(state.latest_attempt).toMatchObject({
      attempt_id: "attempt:state:1",
      outcome: "accepted",
    });
    expect(JSON.stringify(state)).not.toContain("v1/");
  });

  it("ages the retained batch from its observations, not from ingestion timing", async () => {
    // The reviewed regression, end to end: the fixture's newest bar ends at 08:03:00 and it
    // normalizes at 08:03:30. A read at 08:05:15 is 105s after normalization but 135s after
    // the observations, so the policy's 120s fresh window has already elapsed.
    await persistAccepted();
    const state = await readState("2026-08-12T08:05:15.000Z");

    expect(state.last_good?.data_through_at).toBe("2026-08-12T08:03:00.000Z");
    expect(state.last_good?.freshness).toBe("delayed");
    expect(state.degraded_reasons).toEqual(["DELAYED"]);
    expect(state.state).toBe("degraded");
  });

  it("never refreshes the last-good timestamp when a later attempt fails", async () => {
    await persistAccepted();
    await insertAttempt({
      attemptId: "attempt:state:2",
      outcome: "failed",
      completedAt: "2026-08-12T08:03:50.000Z",
      failureCode: "OBJECT_STORE_UNAVAILABLE",
    });

    const state = await readState();
    expect(state.state).toBe("degraded");
    expect(state.last_good).toMatchObject({
      attempt_id: "attempt:state:1",
      completed_at: ACCEPTED_AT,
    });
    expect(state.latest_attempt).toMatchObject({
      attempt_id: "attempt:state:2",
      outcome: "failed",
      failure_code: "OBJECT_STORE_UNAVAILABLE",
    });
    expect(state.degraded_reasons).toEqual(["PERSISTENCE_FAILURE"]);
    await expect(
      env.DB.prepare(
        `SELECT accepted_attempt_id FROM ingestion_current_pointers WHERE stream_id = ?`,
      )
        .bind(INGESTION_STREAM_ID)
        .first(),
    ).resolves.toEqual({ accepted_attempt_id: "attempt:state:1" });
  });

  it("surfaces a quarantined latest attempt while retaining the last-good batch", async () => {
    await persistAccepted();
    await insertAttempt({
      attemptId: "attempt:state:3",
      outcome: "quarantined",
      completedAt: "2026-08-12T08:04:00.000Z",
    });
    await env.DB.prepare(
      `INSERT INTO ingestion_attempt_findings (attempt_id, schema_version, finding_code, occurrence_count)
       VALUES ('attempt:state:3', '1.0.0', 'LICENSING_RESTRICTED', 1)`,
    ).run();

    const state = await readState();
    expect(state.degraded_reasons).toEqual(["QUARANTINED"]);
    expect(state.latest_attempt?.finding_codes).toEqual(["LICENSING_RESTRICTED"]);
    expect(state.last_good?.attempt_id).toBe("attempt:state:1");
  });

  it("reports a contract violation for a persisted timestamp that is not a real instant", async () => {
    // The ledger only GLOB-matches timestamp shape, so an impossible calendar date can be
    // persisted. The route must refuse it instead of publishing it as operator truth.
    await insertAttempt({
      attemptId: "attempt:state:invalid",
      outcome: "failed",
      completedAt: "2026-13-45T99:00:00.000Z",
      failureCode: "LEDGER_UNAVAILABLE",
    });

    const response = await handleRequest(
      new Request("https://dexera.invalid/api/v1/ingestion-state"),
      env,
    );
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "ingestion_state_contract_violation",
    });
  });

  it("reports a retryable outage when the ledger tables are unreachable", async () => {
    await env.DB.prepare("DROP TABLE ingestion_current_pointers").run();
    const reader = new D1IngestionStateReader(env.DB);
    await expect(reader.read(INGESTION_STREAM_ID)).rejects.toMatchObject({
      code: "LEDGER_UNAVAILABLE",
      retryability: "retryable",
    });
  });
});
