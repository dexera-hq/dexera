import fixture from "../../../../fixtures/ui/v1/fx-dashboard.json";
import type { Status } from "@/components/patterns/status-badge";

interface FxRow {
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
}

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

type FixtureMessageKey = (typeof knownFixtureMessageKeys)[keyof typeof knownFixtureMessageKeys];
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

const fxRows: FxRow[] = fixture.rows.map((row) => {
  const messageKey = fixtureMessageKeys[row.instrument];
  if (!messageKey) {
    throw new Error(`Missing fixture message key for ${row.instrument}`);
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
    messageKey,
  };
});

export { fixture, fxRows };
export type { FixtureMessageKey, FxRow };
