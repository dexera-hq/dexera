import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeEach, describe, expect, inject, it } from "vitest";
import type { NormalizedProviderBatch } from "../../../contracts/generated/typescript/contracts";
import completeFixture from "../../../fixtures/provider/v1/normalized-batch-complete.json";
import { BatchPersistenceService } from "../src/batch-persistence";
import { D1IngestionLedger, R2ImmutableObjectStore } from "../src/cloudflare-persistence";
import type { PersistBatchRequest, SourceRepresentationInput } from "../src/persistence-types";
import { createObjectReference } from "../src/storage-identity";

declare module "vitest" {
  export interface ProvidedContext {
    d1Migrations: D1Migration[];
  }
}

const complete = completeFixture as NormalizedProviderBatch;
const encoder = new TextEncoder();

function source(): SourceRepresentationInput {
  return {
    representation: "raw_payload",
    bytes: encoder.encode('{"fixture":"licensed-safe-miniflare-source-v1"}'),
    contentType: "application/json",
    createdAt: complete.source.received_at,
    encoding: "identity",
    retention: { schema_version: "1.0.0", state: "indefinite" },
  };
}

function request(overrides: Partial<PersistBatchRequest> = {}): PersistBatchRequest {
  return {
    attemptId: "attempt:miniflare:1",
    streamId: "fx:universe",
    idempotencyKey: "ingest-universe:miniflare:1",
    attemptNumber: 1,
    batch: structuredClone(complete),
    source: source(),
    ...overrides,
  };
}

describe("Cloudflare persistence adapters", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB, inject("d1Migrations"));
  });

  it("conditionally creates R2 objects and matches byte-identical retries", async () => {
    const objects = new R2ImmutableObjectStore(env.RAW_DATA);
    const bytes = encoder.encode("licensed-safe-r2-adapter");
    const reference = await createObjectReference({
      bytes,
      contentType: "application/json",
      createdAt: "2026-08-12T08:03:10.000Z",
      encoding: "identity",
      kind: "source_raw",
      licensingState: "fixture",
      sourceId: "fixture:licensed-safe:synthetic-fx-v1",
    });

    await expect(objects.write({ reference, bytes })).resolves.toBe("created");
    await expect(objects.write({ reference, bytes: new Uint8Array(bytes) })).resolves.toBe(
      "matched",
    );
    await expect(objects.read(reference)).resolves.toEqual(bytes);

    await env.RAW_DATA.put(reference.key, "corrupt");
    await expect(objects.write({ reference, bytes })).rejects.toMatchObject({
      code: "HASH_MISMATCH",
      retryability: "permanent",
    });
  });

  it("persists and replays through local D1 and R2 without duplicate pointer advances", async () => {
    const objects = new R2ImmutableObjectStore(env.RAW_DATA);
    const ledger = new D1IngestionLedger(env.DB);
    const objectCountBefore = (await env.RAW_DATA.list({ prefix: "v1/" })).objects.length;
    const persistence = new BatchPersistenceService(objects, ledger, {
      now: () => new Date("2026-08-12T10:00:00.000Z"),
    });

    const first = await persistence.persist(request());
    const replay = await persistence.persist(
      request({ attemptId: "attempt:miniflare:2", attemptNumber: 2 }),
    );
    expect(first).toMatchObject({ status: "accepted", disposition: "persisted" });
    expect(replay).toEqual({ ...first, disposition: "replayed" });
    await expect(
      env.DB.prepare(
        `SELECT
          (SELECT count(*) FROM ingestion_attempts) AS attempts,
          (SELECT accepted_attempt_id FROM ingestion_current_pointers
           WHERE stream_id = 'fx:universe') AS pointer`,
      ).first(),
    ).resolves.toEqual({ attempts: 1, pointer: "attempt:miniflare:1" });
    expect((await env.RAW_DATA.list({ prefix: "v1/" })).objects).toHaveLength(
      objectCountBefore + 3,
    );
  });

  it("rolls back the ledger insert when current-pointer advancement fails", async () => {
    const objects = new R2ImmutableObjectStore(env.RAW_DATA);
    const ledger = new D1IngestionLedger(env.DB);
    const firstPersistence = new BatchPersistenceService(objects, ledger, {
      now: () => new Date("2026-08-12T10:00:00.000Z"),
    });
    await expect(firstPersistence.persist(request())).resolves.toMatchObject({
      status: "accepted",
    });

    const laterBatch = structuredClone(complete);
    laterBatch.id = "batch:licensed-safe:miniflare-later:20260812t0805z";
    laterBatch.source.id = "source-ref:licensed-safe:miniflare-later:20260812t0805z";
    laterBatch.source.source_batch_id = "source-batch:licensed-safe:miniflare-later:20260812t0805z";
    laterBatch.normalized_at = "2026-08-12T08:05:30.000Z";
    const backwardClockPersistence = new BatchPersistenceService(objects, ledger, {
      now: () => new Date("2026-08-12T09:00:00.000Z"),
    });
    await expect(
      backwardClockPersistence.persist(
        request({
          attemptId: "attempt:miniflare-backward:1",
          idempotencyKey: "ingest-universe:miniflare-backward",
          batch: laterBatch,
        }),
      ),
    ).resolves.toEqual({
      status: "failed",
      code: "LEDGER_UNAVAILABLE",
      retryability: "retryable",
      attemptId: "attempt:miniflare-backward:1",
    });

    await expect(
      env.DB.prepare(
        `SELECT
          (SELECT count(*) FROM ingestion_attempts) AS attempts,
          (SELECT accepted_attempt_id FROM ingestion_current_pointers
           WHERE stream_id = 'fx:universe') AS pointer`,
      ).first(),
    ).resolves.toEqual({ attempts: 1, pointer: "attempt:miniflare:1" });
  });
});
