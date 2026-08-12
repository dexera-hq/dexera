export function validateDashboardFixture(fixture) {
  const allowedFreshness = new Set([
    "fresh",
    "delayed",
    "stale",
    "partial",
    "unavailable",
    "market_closed",
  ]);
  const decimalPattern = /^-?\d+\.\d+$/;
  const instrumentPattern = /^[A-Z]{3}\/[A-Z]{3}$/;
  if (
    fixture.schema_version !== "1.0.0" ||
    fixture.licensing_state !== "fixture" ||
    !fixture.fixture_id?.startsWith("licensed-safe:") ||
    !fixture.source_id?.startsWith("fixture:licensed-safe:") ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fixture.observed_at) ||
    !Array.isArray(fixture.rows) ||
    fixture.rows.length < 12
  ) {
    return false;
  }

  const instruments = new Set();
  for (const row of fixture.rows) {
    if (
      !instrumentPattern.test(row.instrument) ||
      instruments.has(row.instrument) ||
      !decimalPattern.test(row.price) ||
      !decimalPattern.test(row.change_percent) ||
      !decimalPattern.test(row.volatility) ||
      !/^\d+$/.test(row.range_position) ||
      !allowedFreshness.has(row.freshness) ||
      !["low", "medium", "high"].includes(row.confidence) ||
      !Number.isInteger(row.evidence_count) ||
      typeof row.driver !== "string" ||
      typeof row.uncertainty !== "string"
    ) {
      return false;
    }
    instruments.add(row.instrument);
  }
  return true;
}
