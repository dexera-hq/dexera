import { describe, expect, it } from "vitest";
import { D1IngestionStateReader } from "./d1-ingestion-state-reader";
import { IngestionStateContractError } from "./ingestion-state-types";

const STREAM = "fx:universe";
const MANIFEST_ID = `manifest:sha256:${"a".repeat(64)}`;

interface StubRows {
  lastGood?: Record<string, unknown> | null;
  latestAttempt?: Record<string, unknown> | null;
  findings?: { finding_code: string }[];
  throwOn?: "pointer" | "findings";
}

/**
 * Minimal D1 stub. Ledger CHECK constraints make partially populated accepted attempts
 * impossible in the real database, so the reader's defensive guards are exercised here.
 */
function database(rows: StubRows): D1Database {
  const resultsFor = (query: string): unknown[] => {
    if (query.includes("ingestion_attempt_findings")) {
      return rows.findings ?? [];
    }
    if (query.includes("ingestion_current_pointers")) {
      return rows.lastGood === undefined || rows.lastGood === null ? [] : [rows.lastGood];
    }
    return rows.latestAttempt === undefined || rows.latestAttempt === null
      ? []
      : [rows.latestAttempt];
  };
  return {
    prepare(query: string) {
      const statement = {
        query,
        bind: () => statement,
        all() {
          if (rows.throwOn === "findings" && query.includes("ingestion_attempt_findings")) {
            return Promise.reject(new Error("d1 unavailable"));
          }
          return Promise.resolve({ results: resultsFor(query) });
        },
      };
      return statement;
    },
    batch(statements: { query: string }[]) {
      if (rows.throwOn === "pointer") {
        return Promise.reject(new Error("d1 unavailable"));
      }
      return Promise.resolve(
        statements.map((statement) => ({ results: resultsFor(statement.query) })),
      );
    },
  } as unknown as D1Database;
}

function acceptedRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    attempt_id: "attempt:state:1",
    completed_at: "2026-08-12T10:00:00.000Z",
    normalized_at: "2026-08-12T10:00:00.000Z",
    data_through_at: "2026-08-12T10:00:00.000Z",
    data_through_basis: "observed",
    batch_id: "batch:synthetic:1",
    source_id: "fixture:licensed-safe:synthetic-fx-v1",
    source_batch_id: "source-batch:synthetic:1",
    availability: "available",
    completeness: "complete",
    freshness: "fresh",
    expected_instrument_count: 1,
    accepted_instrument_count: 1,
    normalized_bar_count: 10,
    manifest_id: MANIFEST_ID,
    manifest_content_hash: `sha256:${"c".repeat(64)}`,
    manifest_byte_length: 512,
    manifest_revision: 1,
    ...overrides,
  };
}

describe("D1 ingestion state reader", () => {
  it("rejects an accepted attempt that lost its validation summary", async () => {
    const reader = new D1IngestionStateReader(
      database({ lastGood: acceptedRow({ freshness: null }) }),
    );
    await expect(reader.read(STREAM)).rejects.toBeInstanceOf(IngestionStateContractError);
  });

  it("rejects an accepted attempt with incomplete manifest lineage", async () => {
    const reader = new D1IngestionStateReader(
      database({ lastGood: acceptedRow({ manifest_content_hash: null }) }),
    );
    await expect(reader.read(STREAM)).rejects.toBeInstanceOf(IngestionStateContractError);
  });

  it("rejects an accepted attempt with incomplete batch lineage", async () => {
    const reader = new D1IngestionStateReader(
      database({ lastGood: acceptedRow({ source_batch_id: null }) }),
    );
    await expect(reader.read(STREAM)).rejects.toBeInstanceOf(IngestionStateContractError);
  });

  it("orders findings by canonical severity priority rather than storage order", async () => {
    const reader = new D1IngestionStateReader(
      database({
        lastGood: acceptedRow(),
        findings: [{ finding_code: "STALE_BATCH" }, { finding_code: "SCHEMA_INVALID" }],
      }),
    );
    const state = await reader.read(STREAM);
    expect(state.lastGood?.findingCodes).toEqual(["SCHEMA_INVALID", "STALE_BATCH"]);
  });

  it("reports a retryable ledger outage when a query fails", async () => {
    const reader = new D1IngestionStateReader(database({ throwOn: "pointer" }));
    await expect(reader.read(STREAM)).rejects.toMatchObject({
      code: "LEDGER_UNAVAILABLE",
      retryability: "retryable",
    });
  });

  it("returns an empty state when the stream has no pointer or attempts", async () => {
    const reader = new D1IngestionStateReader(database({}));
    await expect(reader.read(STREAM)).resolves.toEqual({ streamId: STREAM });
  });
});
