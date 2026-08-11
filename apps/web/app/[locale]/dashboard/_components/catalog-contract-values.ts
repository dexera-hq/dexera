const ROOT_KEYS = [
  "id",
  "schema_version",
  "catalog_version",
  "asset_class",
  "currencies",
  "freshness_policies",
  "instruments",
] as const;
const CURRENCY_KEYS = ["id", "code", "display_name"] as const;
const POLICY_KEYS = [
  "id",
  "field",
  "cadence_seconds",
  "fresh_max_age_seconds",
  "delayed_max_age_seconds",
  "stale_excludes_current_rankings",
] as const;
const INSTRUMENT_KEYS = [
  "id",
  "symbol",
  "base_currency",
  "quote_currency",
  "display_name",
  "availability",
  "freshness_policy_id",
] as const;

const CURRENCY_CODES = ["AUD", "CAD", "CHF", "EUR", "GBP", "JPY", "NZD", "USD"] as const;
const UNAVAILABLE_REASONS = [
  "provider_approval_pending",
  "coverage_unverified",
  "data_not_licensed",
  "temporarily_unavailable",
] as const;
const EXCLUDED_REASONS = [
  "outside_mvp_universe",
  "insufficient_liquidity",
  "data_quality_not_approved",
] as const;

export {
  CURRENCY_CODES,
  CURRENCY_KEYS,
  EXCLUDED_REASONS,
  INSTRUMENT_KEYS,
  POLICY_KEYS,
  ROOT_KEYS,
  UNAVAILABLE_REASONS,
};
