import fixture from "../../../../fixtures/ui/v1/fx-dashboard.json";
import type { DataGridScenario } from "@/components/patterns/data-grid";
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

const fxRows: FxRow[] = fixture.rows.map((row) => ({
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
}));

const scenarioOptions: { value: DataGridScenario; label: string }[] = [
  { value: "ready", label: "Ready" },
  { value: "loading", label: "Loading" },
  { value: "empty", label: "Empty" },
  { value: "error", label: "Error" },
  { value: "stale", label: "Stale" },
  { value: "partial", label: "Partial" },
  { value: "unavailable", label: "Unavailable" },
  { value: "insufficient", label: "Insufficient data" },
];

const scenarioItems = Object.fromEntries(
  scenarioOptions.map((option) => [option.value, option.label]),
) as Record<DataGridScenario, string>;

const sessionItems = {
  all: "All sessions",
  europe: "Europe",
  americas: "Americas",
  asia: "Asia-Pacific",
} as const;

export { fixture, fxRows, scenarioItems, scenarioOptions, sessionItems };
export type { FxRow };
