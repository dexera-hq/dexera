import type { MarketSnapshot } from "../../../../contracts/generated/typescript/contracts";
import type { Status } from "@/components/patterns/status-badge";

export interface FxRow {
  instrument: string;
  price: string;
  changePercent: string;
  rangePosition: string;
  volatility: string;
  freshness: Status;
  confidence: "low" | "medium" | "high";
  driver: string;
  evidenceCount: number;
  uncertainty: string;
  rank?: number;
  isExcluded: boolean;
  observedAt: string;
  sourceId: string;
}

const supportedStatuses: Status[] = [
  "fresh",
  "delayed",
  "stale",
  "partial",
  "unavailable",
  "market_closed",
];

function parseStatus(value: string): Status {
  if (supportedStatuses.some((status) => status === value)) {
    return value as Status;
  }
  return "insufficient_data";
}

function parseConfidence(value: string): FxRow["confidence"] {
  return value === "high" || value === "medium" ? value : "low";
}

export function parseMarketSnapshot(data: unknown): { snapshot: MarketSnapshot; rows: FxRow[] } {
  if (!data || typeof data !== "object") {
    throw new Error("Invalid snapshot payload: not an object");
  }

  if ((data as Record<string, unknown>).schema_version !== "1.0.0") {
    throw new Error(
      `Unsupported schema version: ${String((data as Record<string, unknown>).schema_version)}`,
    );
  }

  const snapshot = data as MarketSnapshot;
  if (!Array.isArray(snapshot.rows)) {
    throw new Error("Invalid snapshot payload: rows is not an array");
  }

  const rows: FxRow[] = snapshot.rows.map((row) => {
    if (typeof row.instrument !== "string" || !row.instrument) {
      throw new Error("Invalid row: missing instrument");
    }
    if (typeof row.price !== "string" || isNaN(Number(row.price))) {
      throw new Error(`Invalid decimal value for price on ${row.instrument}`);
    }

    return {
      instrument: row.instrument,
      price: row.price,
      changePercent: row.change_percent,
      rangePosition: row.range_position,
      volatility: row.volatility,
      freshness: parseStatus(row.freshness),
      confidence: parseConfidence(row.confidence),
      driver: row.driver,
      evidenceCount: row.evidence_count,
      uncertainty: row.uncertainty,
      rank: row.rank,
      isExcluded: row.is_excluded,
      observedAt: snapshot.observed_at,
      sourceId: snapshot.source_id,
    };
  });

  return { snapshot, rows };
}

import rawFixture from "../../../../fixtures/ui/v1/fx-dashboard.json";
const { snapshot: fixture, rows: fxRows } = parseMarketSnapshot(rawFixture);

export { fixture, fxRows };
