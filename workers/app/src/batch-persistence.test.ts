import { describe, expect, it } from "vitest";
import type { NormalizedProviderBatch } from "../../../contracts/generated/typescript/contracts";
import completeFixture from "../../../fixtures/provider/v1/normalized-batch-complete.json";
import quarantinedFixture from "../../../fixtures/provider/v1/normalized-batch-quarantined.json";
import { BatchPersistenceService } from "./batch-persistence";
import { InMemoryImmutableObjectStore, InMemoryIngestionLedger } from "./persistence-fakes";
import type {
  ImmutableObjectStore,
  PersistBatchRequest,
  SourceRepresentationInput,
} from "./persistence-types";

const complete = completeFixture as NormalizedProviderBatch;
const quarantined = quarantinedFixture as NormalizedProviderBatch;
const encoder = new TextEncoder();

function source(overrides: Partial<SourceRepresentationInput> = {}): SourceRepresentationInput {
  return {
    representation: "raw_payload",
    bytes: encoder.encode('{"fixture":"licensed-safe-source-v1"}'),
    contentType: "application/json",
    createdAt: complete.source.received_at,
    encoding: "identity",
    retention: { schema_version: "1.0.0", state: "indefinite" },
    ...overrides,
  } as SourceRepresentationInput;
}

function request(overrides: Partial<PersistBatchRequest> = {}): PersistBatchRequest {
  return {
    attemptId: "attempt:complete:1",
    streamId: "fx:universe",
    idempotencyKey: "ingest-universe:2026-08-12T08:03",
    attemptNumber: 1,
    batch: structuredClone(complete),
    source: source(),
    ...overrides,
  };
}

function service(
  objects: ImmutableObjectStore = new InMemoryImmutableObjectStore(),
  ledger = new InMemoryIngestionLedger(),
  timestamp = "2026-08-12T09:00:00.000Z",
): BatchPersistenceService {
  return new BatchPersistenceService(objects, ledger, { now: () => new Date(timestamp) });
}

function lastBar(
  batch: NormalizedProviderBatch,
): NormalizedProviderBatch["instruments"][number]["bars"][number] {
  const bar = batch.instruments[0]?.bars[2];
  if (bar === undefined) {
    throw new Error("Correction fixture bar is required");
  }
  return bar;
}

describe("BatchPersistenceService", () => {
  it("writes immutable objects before atomically recording and advancing last-good state", async () => {
    const operations: string[] = [];
    const objects = new InMemoryImmutableObjectStore(operations);
    const ledger = new InMemoryIngestionLedger(operations);
    const persistence = service(objects, ledger);

    const first = await persistence.persist(request());
    expect(first).toMatchObject({ status: "accepted", disposition: "persisted" });
    expect(objects.objects.size).toBe(3);
    expect(ledger.attempts).toHaveLength(1);
    expect(ledger.pointers.get("fx:universe")).toBe("attempt:complete:1");
    expect(operations).toEqual([
      "object:write:source_raw",
      "object:write:normalized_batch",
      "object:write:batch_manifest",
      "ledger:attempt",
      "ledger:pointer",
    ]);

    const beforeReplay = [...operations];
    const replay = await persistence.persist(
      request({ attemptId: "attempt:complete:2", attemptNumber: 2 }),
    );
    expect(replay).toEqual({ ...first, disposition: "replayed" });
    expect(operations).toEqual(beforeReplay);
    expect(objects.objects.size).toBe(3);
    expect(ledger.commits).toHaveLength(1);
  });

  it("rejects idempotency replays into a different stream", async () => {
    const acceptedObjects = new InMemoryImmutableObjectStore();
    const acceptedLedger = new InMemoryIngestionLedger();
    const acceptedPersistence = service(acceptedObjects, acceptedLedger);
    await acceptedPersistence.persist(request());

    await expect(
      acceptedPersistence.persist(
        request({ attemptId: "attempt:complete:2", attemptNumber: 2, streamId: "fx:secondary" }),
      ),
    ).resolves.toMatchObject({ status: "failed", code: "IDEMPOTENCY_CONFLICT" });
    expect(acceptedLedger.pointers.has("fx:secondary")).toBe(false);

    const terminalLedger = new InMemoryIngestionLedger();
    const terminalPersistence = service(new InMemoryImmutableObjectStore(), terminalLedger);
    const terminalRequest = request({
      attemptId: "attempt:quarantined:stream",
      idempotencyKey: "ingest-universe:quarantined:stream",
      batch: structuredClone(quarantined),
      source: undefined,
    });
    await terminalPersistence.persist(terminalRequest);

    await expect(
      terminalPersistence.persist({ ...terminalRequest, streamId: "fx:secondary" }),
    ).resolves.toMatchObject({ status: "failed", code: "IDEMPOTENCY_CONFLICT" });
    expect(terminalLedger.attempts).toHaveLength(1);
  });

  it.each([
    ["attemptId", { attemptId: "   " }],
    ["streamId", { streamId: "   " }],
    ["idempotencyKey", { idempotencyKey: "   " }],
  ] as const)("rejects a whitespace-only %s before writing objects", async (_field, overrides) => {
    const objects = new InMemoryImmutableObjectStore();

    await expect(service(objects).persist(request(overrides))).resolves.toMatchObject({
      status: "failed",
      code: "VALIDATION_INVALID",
      retryability: "permanent",
    });
    expect(objects.objects.size).toBe(0);
  });

  it("records quarantine findings without writing objects or changing a pointer", async () => {
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    const persistence = service(objects, ledger);
    const batch = structuredClone(quarantined);
    const repeatedFinding = batch.findings[1];
    if (repeatedFinding === undefined) {
      throw new Error("Quarantine fixture finding is required");
    }
    batch.findings.push(structuredClone(repeatedFinding));

    const first = await persistence.persist(
      request({
        attemptId: "attempt:quarantined:1",
        idempotencyKey: "ingest-universe:2026-08-12T08:01",
        batch,
        source: undefined,
      }),
    );
    expect(first).toEqual({
      status: "quarantined",
      disposition: "recorded",
      retryability: "permanent",
      attemptId: "attempt:quarantined:1",
    });
    expect(objects.objects.size).toBe(0);
    expect(ledger.pointers.size).toBe(0);
    expect(ledger.commits[0]?.findings).toEqual([
      { code: "LICENSING_RESTRICTED", occurrenceCount: 1 },
      { code: "SOURCE_UNAVAILABLE", occurrenceCount: 2 },
    ]);

    await expect(
      persistence.persist(
        request({
          attemptId: "attempt:quarantined:1",
          idempotencyKey: "ingest-universe:2026-08-12T08:01",
          batch,
          source: undefined,
        }),
      ),
    ).resolves.toMatchObject({ status: "quarantined", disposition: "replayed" });
    expect(ledger.commits).toHaveLength(1);
  });

  it("records rejected validation as a permanent terminal outcome", async () => {
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    const rejected = structuredClone(quarantined);
    rejected.validation = "rejected";
    rejected.findings = [{ code: "STATE_INVALID", severity: "error", scope: "batch" }];

    await expect(
      service(objects, ledger).persist(
        request({
          attemptId: "attempt:rejected:1",
          idempotencyKey: "ingest-universe:rejected",
          batch: rejected,
          source: undefined,
        }),
      ),
    ).resolves.toEqual({
      status: "rejected",
      disposition: "recorded",
      retryability: "permanent",
      attemptId: "attempt:rejected:1",
    });
    expect(objects.objects.size).toBe(0);
    expect(ledger.pointers.size).toBe(0);
    expect(ledger.commits[0]?.findings).toEqual([{ code: "STATE_INVALID", occurrenceCount: 1 }]);
  });

  it.each([1, 2, 3])(
    "keeps last-good state unchanged when immutable write %i fails",
    async (write) => {
      const objects = new InMemoryImmutableObjectStore();
      const ledger = new InMemoryIngestionLedger();
      objects.failWriteAt(write);

      await expect(service(objects, ledger).persist(request())).resolves.toMatchObject({
        status: "failed",
        code: "OBJECT_STORE_UNAVAILABLE",
        retryability: "retryable",
      });
      expect(objects.objects.size).toBe(write - 1);
      expect(ledger.pointers.size).toBe(0);
      expect(ledger.attempts[0]?.outcome).toBe("failed");
    },
  );

  it("recovers from a partial object-store failure without moving the prior pointer", async () => {
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    objects.failWriteAt(2);
    const persistence = service(objects, ledger);

    await expect(persistence.persist(request())).resolves.toEqual({
      status: "failed",
      code: "OBJECT_STORE_UNAVAILABLE",
      retryability: "retryable",
      attemptId: "attempt:complete:1",
    });
    expect(objects.objects.size).toBe(1);
    expect(ledger.attempts).toHaveLength(1);
    expect(ledger.attempts[0]?.outcome).toBe("failed");
    expect(ledger.pointers.size).toBe(0);

    await expect(
      persistence.persist(request({ attemptId: "attempt:complete:2", attemptNumber: 2 })),
    ).resolves.toMatchObject({ status: "accepted", disposition: "persisted" });
    expect(objects.objects.size).toBe(3);
    expect(ledger.pointers.get("fx:universe")).toBe("attempt:complete:2");
  });

  it("rolls back an atomic ledger failure and recovers from orphaned immutable objects", async () => {
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    ledger.failCommitAt(2);
    const persistence = service(objects, ledger);

    await expect(persistence.persist(request())).resolves.toMatchObject({
      status: "failed",
      code: "LEDGER_UNAVAILABLE",
      retryability: "retryable",
    });
    expect(objects.objects.size).toBe(3);
    expect(ledger.attempts).toHaveLength(0);
    expect(ledger.pointers.size).toBe(0);

    await expect(
      persistence.persist(request({ attemptId: "attempt:complete:2", attemptNumber: 2 })),
    ).resolves.toMatchObject({ status: "accepted", disposition: "persisted" });
    expect(objects.objects.size).toBe(3);
    expect(ledger.attempts).toHaveLength(1);
  });

  it("detects corrupt orphaned bytes before retrying a ledger commit", async () => {
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    ledger.failCommitAt(2);
    const persistence = service(objects, ledger);
    await persistence.persist(request());
    const normalizedKey = [...objects.objects.keys()][1];
    if (normalizedKey === undefined) {
      throw new Error("Normalized object key is required");
    }
    objects.corrupt(normalizedKey, encoder.encode("corrupt"));

    await expect(
      persistence.persist(request({ attemptId: "attempt:complete:2", attemptNumber: 2 })),
    ).resolves.toEqual({
      status: "failed",
      code: "HASH_MISMATCH",
      retryability: "permanent",
      attemptId: "attempt:complete:2",
    });
    expect(ledger.pointers.size).toBe(0);
  });

  it("classifies hash and idempotency conflicts as permanent without exposing causes", async () => {
    const hashObjects = new InMemoryImmutableObjectStore();
    const hashLedger = new InMemoryIngestionLedger();
    hashObjects.failWriteAt(1, "HASH_MISMATCH");
    await expect(service(hashObjects, hashLedger).persist(request())).resolves.toEqual({
      status: "failed",
      code: "HASH_MISMATCH",
      retryability: "permanent",
      attemptId: "attempt:complete:1",
    });
    expect(hashLedger.attempts[0]?.outcome).toBe("failed");

    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    const persistence = service(objects, ledger);
    await persistence.persist(request());
    const changed = structuredClone(complete);
    changed.id = "batch:licensed-safe:complete-conflict:20260812t0803z";
    const result = await persistence.persist(
      request({ attemptId: "attempt:conflict:2", attemptNumber: 2, batch: changed }),
    );
    expect(result).toEqual({
      status: "failed",
      code: "IDEMPOTENCY_CONFLICT",
      retryability: "permanent",
      attemptId: "attempt:conflict:2",
    });
    expect(JSON.stringify(result)).not.toContain("licensed-safe-source-v1");
    expect(objects.objects.size).toBe(3);
    expect(ledger.pointers.get("fx:universe")).toBe("attempt:complete:1");
  });

  it("persists immutable corrections and rejects metadata-only or forked successors", async () => {
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    const persistence = service(objects, ledger);
    const base = await persistence.persist(request());
    if (base.status !== "accepted") {
      throw new Error("Base persistence must be accepted");
    }

    const correctedBatch = structuredClone(complete);
    correctedBatch.id = "batch:licensed-safe:complete-correction:20260812t0804z";
    correctedBatch.normalized_at = "2026-08-12T08:04:30.000Z";
    lastBar(correctedBatch).close = "1.16871";
    const corrected = await persistence.persist(
      request({
        attemptId: "attempt:correction:1",
        idempotencyKey: "ingest-universe:2026-08-12T08:04:correction",
        batch: correctedBatch,
        correction: { supersedesManifestId: base.manifestId },
      }),
    );
    expect(corrected).toMatchObject({ status: "accepted", disposition: "persisted" });
    const baseManifest = ledger.commits[0]?.attempt.manifest;
    const correctionManifest = ledger.commits[1]?.attempt.manifest;
    expect(correctionManifest).toMatchObject({
      revision: 2,
      supersedes: base.manifestId,
    });
    expect(correctionManifest?.source.object).toEqual(baseManifest?.source.object);
    expect(correctionManifest?.normalized.object.supersedes).toBe(
      baseManifest?.normalized.object.id,
    );
    expect(objects.objects.size).toBe(5);

    const pointer = ledger.pointers.get("fx:universe");
    await expect(
      persistence.persist(
        request({
          attemptId: "attempt:metadata-only:1",
          idempotencyKey: "ingest-universe:metadata-only",
          correction: {
            supersedesManifestId:
              corrected.status === "accepted" ? corrected.manifestId : base.manifestId,
          },
          batch: correctedBatch,
        }),
      ),
    ).resolves.toMatchObject({ status: "failed", code: "SUPERSESSION_INVALID" });
    expect(ledger.pointers.get("fx:universe")).toBe(pointer);

    const forked = structuredClone(correctedBatch);
    forked.id = "batch:licensed-safe:fork:20260812t0805z";
    forked.normalized_at = "2026-08-12T08:05:30.000Z";
    lastBar(forked).close = "1.16872";
    await expect(
      persistence.persist(
        request({
          attemptId: "attempt:fork:1",
          idempotencyKey: "ingest-universe:fork",
          batch: forked,
          correction: { supersedesManifestId: base.manifestId },
        }),
      ),
    ).resolves.toMatchObject({ status: "failed", code: "SUPERSESSION_INVALID" });
    expect(objects.objects.size).toBe(5);
  });

  it("requires an audit representation when raw storage is prohibited", async () => {
    const restricted = structuredClone(complete);
    restricted.licensing = {
      schema_version: "1.0.0",
      state: "restricted",
      rights_reference_id: "rights:opaque:storage-restricted-v1",
      restrictions: ["storage_not_permitted"],
    };
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    const persistence = service(objects, ledger);

    await expect(
      persistence.persist(
        request({
          attemptId: "attempt:raw-prohibited:1",
          idempotencyKey: "ingest-universe:raw-prohibited",
          batch: restricted,
        }),
      ),
    ).resolves.toMatchObject({ status: "failed", code: "RAW_STORAGE_PROHIBITED" });
    expect(objects.objects.size).toBe(0);

    await expect(
      persistence.persist(
        request({
          attemptId: "attempt:audit:1",
          idempotencyKey: "ingest-universe:audit",
          batch: restricted,
          source: source({
            representation: "audit_record",
            auditProfileId: "audit-profile:licensed-safe:batch-summary-v1",
          }),
        }),
      ),
    ).resolves.toMatchObject({ status: "accepted", disposition: "persisted" });
    expect(ledger.commits.at(-1)?.attempt.manifest?.source.representation).toBe("audit_record");
  });

  it.each(["not-a-date", "2026-08-13T00:00:00Z"])(
    "rejects a malformed or noncanonical retention expiry %s",
    async (expiresAt) => {
      const objects = new InMemoryImmutableObjectStore();

      await expect(
        service(objects).persist(
          request({
            source: source({
              retention: {
                schema_version: "1.0.0",
                state: "expires_at",
                expires_at: expiresAt,
              },
            }),
          }),
        ),
      ).resolves.toMatchObject({
        status: "failed",
        code: "VALIDATION_INVALID",
        retryability: "permanent",
      });
      expect(objects.objects.size).toBe(0);
    },
  );

  it("rejects an audit profile ID outside the storage contract", async () => {
    const objects = new InMemoryImmutableObjectStore();

    await expect(
      service(objects).persist(
        request({
          source: source({
            representation: "audit_record",
            auditProfileId: "https://provider.invalid/audit-profile",
          }),
        }),
      ),
    ).resolves.toMatchObject({
      status: "failed",
      code: "VALIDATION_INVALID",
      retryability: "permanent",
    });
    expect(objects.objects.size).toBe(0);
  });

  it("reconciles simultaneous identical requests to one accepted commit", async () => {
    const objects = new InMemoryImmutableObjectStore();
    const ledger = new InMemoryIngestionLedger();
    const persistence = service(objects, ledger);
    const results = await Promise.all([
      persistence.persist(request()),
      persistence.persist(request({ attemptId: "attempt:complete:2", attemptNumber: 2 })),
    ]);

    expect(results.map((result) => result.status)).toEqual(["accepted", "accepted"]);
    expect(results.map((result) => "disposition" in result && result.disposition).sort()).toEqual([
      "persisted",
      "replayed",
    ]);
    expect(objects.objects.size).toBe(3);
    expect(ledger.commits).toHaveLength(1);
    expect(ledger.attempts.filter((attempt) => attempt.outcome === "accepted")).toHaveLength(1);
  });
});
