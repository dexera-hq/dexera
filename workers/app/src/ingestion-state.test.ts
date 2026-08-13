import { describe, expect, it } from "vitest";
import type { IngestionState } from "../../../contracts/generated/typescript/contracts";
import { handleIngestionStateRequest } from "./ingestion-state";
import type {
  IngestionStateReader,
  StoredIngestionState,
  StoredLastGood,
  StoredLatestAttempt,
} from "./ingestion-state-types";
import { PersistenceError } from "./persistence-types";

const STREAM = "fx:universe";
const OBSERVED_AT = "2026-08-12T09:00:00.000Z";
// 30 seconds before the read: inside the catalog's 120s fresh window.
const LAST_GOOD_AT = "2026-08-12T08:59:30.000Z";
const MANIFEST_ID = `manifest:sha256:${"a".repeat(64)}`;
const MANIFEST_HASH = `sha256:${"c".repeat(64)}`;

function reader(state: Partial<StoredIngestionState> = {}): IngestionStateReader {
  return { read: () => Promise.resolve({ streamId: STREAM, ...state }) };
}

function failingReader(error: Error): IngestionStateReader {
  return {
    read: () => Promise.reject(error),
  };
}

function lastGood(overrides: Partial<StoredLastGood> = {}): StoredLastGood {
  return {
    attemptId: "attempt:complete:1",
    completedAt: LAST_GOOD_AT,
    normalizedAt: LAST_GOOD_AT,
    dataThrough: { basis: "observed", at: LAST_GOOD_AT },
    batchId: "batch:synthetic:1",
    sourceId: "fixture:licensed-safe:synthetic-fx-v1",
    sourceBatchId: "source-batch:synthetic:1",
    availability: "available",
    completeness: "complete",
    freshness: "fresh",
    expectedInstrumentCount: 1,
    acceptedInstrumentCount: 1,
    normalizedBarCount: 10,
    manifest: {
      id: MANIFEST_ID,
      contentHash: MANIFEST_HASH,
      byteLength: 512,
      revision: 1,
    },
    findingCodes: [],
    ...overrides,
  };
}

function latestAttempt(overrides: Partial<StoredLatestAttempt> = {}): StoredLatestAttempt {
  return {
    attemptId: "attempt:complete:1",
    outcome: "accepted",
    completedAt: LAST_GOOD_AT,
    findingCodes: [],
    ...overrides,
  };
}

async function get(
  stateReader: IngestionStateReader | undefined,
  method = "GET",
): Promise<{ response: Response; body: IngestionState }> {
  const response = await handleIngestionStateRequest(
    new Request("https://dexera.invalid/api/v1/ingestion-state", { method }),
    () => "11111111-1111-4111-8111-111111111111",
    stateReader,
    () => new Date(OBSERVED_AT),
  );
  return { response, body: await response.json() };
}

describe("ingestion state route", () => {
  it("rejects non-GET methods with a versioned error", async () => {
    const { response } = await get(reader(), "POST");
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
  });

  it("returns an explicit no-history state instead of fabricated empty success", async () => {
    const { response, body } = await get(reader());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      schema_version: "1.0.0",
      stream_id: STREAM,
      observed_at: OBSERVED_AT,
      state: "no_history",
      degraded_reasons: [],
    });
  });

  it("reports a ready state with contract-safe manifest lineage", async () => {
    const { body } = await get(reader({ lastGood: lastGood(), latestAttempt: latestAttempt() }));
    expect(body.state).toBe("ready");
    expect(body.degraded_reasons).toEqual([]);
    expect(body.last_good).toEqual({
      attempt_id: "attempt:complete:1",
      completed_at: LAST_GOOD_AT,
      normalized_at: LAST_GOOD_AT,
      data_through_at: LAST_GOOD_AT,
      data_through_basis: "observed",
      batch_id: "batch:synthetic:1",
      source_id: "fixture:licensed-safe:synthetic-fx-v1",
      source_batch_id: "source-batch:synthetic:1",
      availability: "available",
      completeness: "complete",
      freshness: "fresh",
      counts: { expected_instruments: 1, accepted_instruments: 1, normalized_bars: 10 },
      manifest: {
        id: MANIFEST_ID,
        content_hash: MANIFEST_HASH,
        byte_length: 512,
        revision: 1,
      },
      finding_codes: [],
    });
  });

  it("never refreshes the last-good timestamp from a failed latest attempt", async () => {
    const { body } = await get(
      reader({
        lastGood: lastGood(),
        latestAttempt: latestAttempt({
          attemptId: "attempt:complete:2",
          outcome: "failed",
          completedAt: "2026-08-12T08:59:45.000Z",
          failureCode: "LEDGER_UNAVAILABLE",
        }),
      }),
    );
    expect(body.state).toBe("degraded");
    expect(body.last_good?.completed_at).toBe(LAST_GOOD_AT);
    expect(body.latest_attempt).toEqual({
      attempt_id: "attempt:complete:2",
      outcome: "failed",
      completed_at: "2026-08-12T08:59:45.000Z",
      failure_code: "LEDGER_UNAVAILABLE",
      finding_codes: [],
    });
    expect(body.degraded_reasons).toEqual(["PERSISTENCE_FAILURE"]);
  });

  it("represents freshness, coverage, and availability degradation separately", async () => {
    const { body } = await get(
      reader({
        lastGood: lastGood({
          freshness: "stale",
          completeness: "partial",
          availability: "market_closed",
          acceptedInstrumentCount: 0,
          findingCodes: ["STALE_BATCH", "PARTIAL_BATCH"],
        }),
        latestAttempt: latestAttempt(),
      }),
    );
    expect(body.state).toBe("degraded");
    expect(body.degraded_reasons).toEqual(["STALE", "PARTIAL", "MARKET_CLOSED"]);
    expect(body.last_good?.finding_codes).toEqual(["STALE_BATCH", "PARTIAL_BATCH"]);
  });

  it("describes an accepted market-closed batch as empty rather than partially covered", async () => {
    const { body } = await get(
      reader({
        lastGood: lastGood({
          dataThrough: { basis: "not_applicable" },
          availability: "market_closed",
          completeness: "empty",
          freshness: "not_applicable",
          acceptedInstrumentCount: 0,
          normalizedBarCount: 0,
        }),
        latestAttempt: latestAttempt(),
      }),
    );
    expect(body.degraded_reasons).toEqual(["EMPTY", "MARKET_CLOSED"]);
    expect(body.degraded_reasons).not.toContain("PARTIAL");
  });

  it("reports delayed freshness and unavailable sources as distinct reasons", async () => {
    const { body } = await get(
      reader({
        lastGood: lastGood({ freshness: "delayed", availability: "unavailable" }),
        latestAttempt: latestAttempt(),
      }),
    );
    expect(body.degraded_reasons).toEqual(["DELAYED", "UNAVAILABLE"]);
  });

  it.each([
    ["quarantined", "QUARANTINED"],
    ["rejected", "REJECTED"],
  ] as const)("surfaces a %s latest attempt as %s", async (outcome, expected) => {
    const { body } = await get(
      reader({
        lastGood: lastGood(),
        latestAttempt: latestAttempt({
          attemptId: "attempt:complete:2",
          outcome,
          findingCodes: ["LICENSING_RESTRICTED"],
        }),
      }),
    );
    expect(body.state).toBe("degraded");
    expect(body.degraded_reasons).toEqual([expected]);
    expect(body.last_good?.completed_at).toBe(LAST_GOOD_AT);
  });

  it("does not claim readiness when history exists without an accepted batch", async () => {
    const { body } = await get(
      reader({
        latestAttempt: latestAttempt({
          outcome: "failed",
          failureCode: "OBJECT_STORE_UNAVAILABLE",
        }),
      }),
    );
    expect(body.state).toBe("degraded");
    expect(body.last_good).toBeUndefined();
    expect(body.degraded_reasons).toEqual(["PERSISTENCE_FAILURE"]);
  });

  it("re-grades an aged last-good batch instead of reporting the freshness it had at ingest", async () => {
    // Nothing new was persisted for a day; the stored value still says "fresh".
    const { body } = await get(
      reader({
        lastGood: lastGood({
          completedAt: "2026-08-11T09:00:00.000Z",
          normalizedAt: "2026-08-11T09:00:00.000Z",
          dataThrough: { basis: "observed", at: "2026-08-11T09:00:00.000Z" },
          freshness: "fresh",
        }),
        latestAttempt: latestAttempt({ completedAt: "2026-08-11T09:00:00.000Z" }),
      }),
    );
    expect(body.state).toBe("degraded");
    expect(body.degraded_reasons).toEqual(["STALE"]);
    expect(body.last_good?.freshness).toBe("stale");
  });

  it("never claims readiness when the observation anchor is unknown", async () => {
    // A batch accepted before coverage existed whose grade admits no safe reconstruction.
    const { body } = await get(
      reader({
        lastGood: lastGood({ dataThrough: { basis: "unknown" }, freshness: "stale" }),
        latestAttempt: latestAttempt(),
      }),
    );
    expect(body.state).toBe("degraded");
    expect(body.degraded_reasons).toEqual(["STALE", "COVERAGE_UNKNOWN"]);
    expect(body.last_good?.data_through_basis).toBe("unknown");
    expect(body.last_good).not.toHaveProperty("data_through_at");
  });

  it("does not re-grade freshness from an unknown anchor", async () => {
    const { body } = await get(
      reader({
        lastGood: lastGood({ dataThrough: { basis: "unknown" }, freshness: "delayed" }),
        latestAttempt: latestAttempt(),
      }),
    );
    // The stored grade is reported as-is; elapsed time cannot be measured without an anchor.
    expect(body.last_good?.freshness).toBe("delayed");
    expect(body.degraded_reasons).toEqual(["DELAYED", "COVERAGE_UNKNOWN"]);
  });

  it("marks a reconstructed anchor as a bound rather than an observation", async () => {
    const { body } = await get(
      reader({
        lastGood: lastGood({
          dataThrough: { basis: "estimated_lower_bound", at: "2026-08-12T08:59:30.000Z" },
        }),
        latestAttempt: latestAttempt(),
      }),
    );
    expect(body.last_good?.data_through_basis).toBe("estimated_lower_bound");
    expect(body.state).toBe("ready");
  });

  it("ages the batch from its observations, not from normalization or commit", async () => {
    // The reviewed regression: observations end 135s before the read while normalization and
    // commit are only seconds old, so anchoring on either would still report fresh.
    const { body } = await get(
      reader({
        lastGood: lastGood({
          dataThrough: { basis: "observed", at: "2026-08-12T08:57:45.000Z" },
          normalizedAt: "2026-08-12T08:59:30.000Z",
          completedAt: "2026-08-12T08:59:50.000Z",
        }),
        latestAttempt: latestAttempt({ completedAt: "2026-08-12T08:59:50.000Z" }),
      }),
    );
    expect(body.degraded_reasons).toEqual(["DELAYED"]);
    expect(body.last_good?.freshness).toBe("delayed");
  });

  it("escalates a batch older than the fresh threshold to delayed", async () => {
    const { body } = await get(
      reader({
        // 5 minutes old: past fresh_max_age_seconds (120) but within delayed_max_age (900).
        lastGood: lastGood({
          completedAt: "2026-08-12T08:55:00.000Z",
          normalizedAt: "2026-08-12T08:55:00.000Z",
          dataThrough: { basis: "observed", at: "2026-08-12T08:55:00.000Z" },
        }),
        latestAttempt: latestAttempt({ completedAt: "2026-08-12T08:55:00.000Z" }),
      }),
    );
    expect(body.degraded_reasons).toEqual(["DELAYED"]);
    expect(body.last_good?.freshness).toBe("delayed");
  });

  it("does not read elapsed time as decay for a market-closed batch", async () => {
    const { body } = await get(
      reader({
        lastGood: lastGood({
          completedAt: "2026-08-11T09:00:00.000Z",
          normalizedAt: "2026-08-11T09:00:00.000Z",
          dataThrough: { basis: "not_applicable" },
          availability: "market_closed",
          completeness: "empty",
          freshness: "not_applicable",
          acceptedInstrumentCount: 0,
          normalizedBarCount: 0,
        }),
        latestAttempt: latestAttempt({ completedAt: "2026-08-11T09:00:00.000Z" }),
      }),
    );
    expect(body.degraded_reasons).toEqual(["EMPTY", "MARKET_CLOSED"]);
    expect(body.last_good?.freshness).toBe("not_applicable");
  });

  it("publishes only contract fields, never storage keys or payload bytes", async () => {
    const { body } = await get(reader({ lastGood: lastGood(), latestAttempt: latestAttempt() }));
    expect(Object.keys(body).sort()).toEqual([
      "degraded_reasons",
      "last_good",
      "latest_attempt",
      "observed_at",
      "schema_version",
      "state",
      "stream_id",
    ]);
    expect(Object.keys(body.last_good ?? {}).sort()).toEqual([
      "attempt_id",
      "availability",
      "batch_id",
      "completed_at",
      "completeness",
      "counts",
      "data_through_at",
      "data_through_basis",
      "finding_codes",
      "freshness",
      "manifest",
      "normalized_at",
      "source_batch_id",
      "source_id",
    ]);
    expect(Object.keys(body.last_good?.manifest ?? {}).sort()).toEqual([
      "byte_length",
      "content_hash",
      "id",
      "revision",
    ]);
  });

  it("refuses a snapshot whose last-good post-dates the latest attempt", async () => {
    const { response } = await get(
      reader({
        lastGood: lastGood({
          completedAt: "2026-08-12T08:59:00.000Z",
          normalizedAt: "2026-08-12T08:59:00.000Z",
        }),
        latestAttempt: latestAttempt({ completedAt: "2026-08-12T08:30:00.000Z" }),
      }),
    );
    expect(response.status).toBe(500);
  });

  it("returns a retryable unavailable error when the ledger cannot be read", async () => {
    const { response, body } = await get(
      failingReader(new PersistenceError("LEDGER_UNAVAILABLE", "retryable")),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toMatchObject({ schema_version: "1.0.0", code: "ingestion_state_unavailable" });
  });

  it("reports a contract violation when persisted state is invalid", async () => {
    const { response, body } = await get(
      reader({
        lastGood: lastGood({ completedAt: "not-a-timestamp", normalizedAt: "not-a-timestamp" }),
      }),
    );
    expect(response.status).toBe(500);
    expect(body).toMatchObject({ code: "ingestion_state_contract_violation" });
  });

  it("reports a contract violation when coverage counts are inconsistent", async () => {
    const { response } = await get(
      reader({
        lastGood: lastGood({ expectedInstrumentCount: 1, acceptedInstrumentCount: 5 }),
      }),
    );
    expect(response.status).toBe(500);
  });

  it("reports a configuration error when the ledger binding is missing", async () => {
    const { response, body } = await get(undefined);
    expect(response.status).toBe(500);
    expect(body).toMatchObject({ code: "configuration_error" });
  });

  it("never leaks raw payloads, object keys, or secrets", async () => {
    const { body } = await get(reader({ lastGood: lastGood(), latestAttempt: latestAttempt() }));
    const serialized = JSON.stringify(body);
    for (const forbidden of ["key", "bytes", "payload", "token", "secret", "bucket"]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
