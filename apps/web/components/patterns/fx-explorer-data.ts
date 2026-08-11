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
  messageKey: FixtureMessageKey;
  rank?: number;
  isExcluded: boolean;
  observedAt: string;
  sourceId: string;
}

// The bounded FX fixture universe maps each instrument to a stable catalog key so
// that driver and uncertainty prose can be shown as localized review-only display
// summaries while the snapshot's raw source text stays unchanged.
const knownFixtureMessageKeys = {
  "EUR/USD": "EUR_USD",
  "GBP/USD": "GBP_USD",
  "USD/JPY": "USD_JPY",
  "AUD/USD": "AUD_USD",
  "USD/CAD": "USD_CAD",
  "NZD/USD": "NZD_USD",
  "EUR/GBP": "EUR_GBP",
  "EUR/JPY": "EUR_JPY",
  "GBP/JPY": "GBP_JPY",
  "AUD/JPY": "AUD_JPY",
  "EUR/CHF": "EUR_CHF",
  "USD/CHF": "USD_CHF",
  "GBP/CHF": "GBP_CHF",
  "AUD/NZD": "AUD_NZD",
  "EUR/AUD": "EUR_AUD",
  "CAD/JPY": "CAD_JPY",
} as const;

export type FixtureMessageKey =
  (typeof knownFixtureMessageKeys)[keyof typeof knownFixtureMessageKeys];
const fixtureMessageKeys: Readonly<Record<string, FixtureMessageKey>> = knownFixtureMessageKeys;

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

function assertDecimalString(value: unknown, field: string, instrument: string): string {
  if (typeof value !== "string" || value === "" || isNaN(Number(value))) {
    throw new Error(`Invalid decimal value for ${field} on ${instrument}`);
  }
  return value;
}

function assertNonEmptyString(value: unknown, field: string, instrument: string): string {
  if (typeof value !== "string" || value === "") {
    throw new Error(`Invalid ${field} on ${instrument}`);
  }
  return value;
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
  const observedAt = assertNonEmptyString(snapshot.observed_at, "observed_at", "snapshot");
  const sourceId = assertNonEmptyString(snapshot.source_id, "source_id", "snapshot");

  const rows: FxRow[] = snapshot.rows.map((row) => {
    if (typeof row.instrument !== "string" || !row.instrument) {
      throw new Error("Invalid row: missing instrument");
    }
    const instrument = row.instrument;
    const messageKey = fixtureMessageKeys[instrument];
    if (!messageKey) {
      throw new Error(`Missing fixture message key for ${instrument}`);
    }
    if (typeof row.freshness !== "string") {
      throw new Error(`Invalid freshness on ${instrument}`);
    }
    if (typeof row.confidence !== "string") {
      throw new Error(`Invalid confidence on ${instrument}`);
    }
    if (typeof row.evidence_count !== "number" || !Number.isInteger(row.evidence_count)) {
      throw new Error(`Invalid evidence_count on ${instrument}`);
    }
    if (typeof row.is_excluded !== "boolean") {
      throw new Error(`Invalid is_excluded on ${instrument}`);
    }
    if (row.rank !== undefined && (typeof row.rank !== "number" || !Number.isInteger(row.rank))) {
      throw new Error(`Invalid rank on ${instrument}`);
    }

    return {
      instrument,
      price: assertDecimalString(row.price, "price", instrument),
      changePercent: assertDecimalString(row.change_percent, "change_percent", instrument),
      rangePosition: assertDecimalString(row.range_position, "range_position", instrument),
      volatility: assertDecimalString(row.volatility, "volatility", instrument),
      freshness: parseStatus(row.freshness),
      confidence: parseConfidence(row.confidence),
      driver: assertNonEmptyString(row.driver, "driver", instrument),
      evidenceCount: row.evidence_count,
      uncertainty: assertNonEmptyString(row.uncertainty, "uncertainty", instrument),
      messageKey,
      rank: row.rank,
      isExcluded: row.is_excluded,
      observedAt,
      sourceId,
    };
  });

  return { snapshot, rows };
}

import rawFixture from "../../../../fixtures/ui/v1/fx-dashboard.json";
const { snapshot: fixture, rows: fxRows } = parseMarketSnapshot(rawFixture);

export { fixture, fxRows };
