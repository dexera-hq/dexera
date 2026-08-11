export const CATALOG_ID = "catalog:fx-mvp:v1";
export const CATALOG_VERSION = "1.0.0";
export const SCHEMA_VERSION = "1.0.0";
export const FRESHNESS_POLICY_ID = "freshness:fx-one-minute-price:v1";

export const APPROVED_CURRENCIES = ["AUD", "CAD", "CHF", "EUR", "GBP", "JPY", "NZD", "USD"];

export const APPROVED_FX_SYMBOLS = [
  "AUD/CAD",
  "AUD/CHF",
  "AUD/JPY",
  "AUD/NZD",
  "AUD/USD",
  "CAD/CHF",
  "CAD/JPY",
  "CHF/JPY",
  "EUR/AUD",
  "EUR/CAD",
  "EUR/CHF",
  "EUR/GBP",
  "EUR/JPY",
  "EUR/NZD",
  "EUR/USD",
  "GBP/AUD",
  "GBP/CAD",
  "GBP/CHF",
  "GBP/JPY",
  "GBP/NZD",
  "GBP/USD",
  "NZD/CAD",
  "NZD/CHF",
  "NZD/JPY",
  "NZD/USD",
  "USD/CAD",
  "USD/CHF",
  "USD/JPY",
];

const UNAVAILABLE_REASONS = new Set([
  "provider_approval_pending",
  "coverage_unverified",
  "data_not_licensed",
  "temporarily_unavailable",
]);
const EXCLUSION_REASONS = new Set([
  "outside_mvp_universe",
  "insufficient_liquidity",
  "data_quality_not_approved",
]);
const SYMBOL_PATTERN = /^[A-Z]{3}\/[A-Z]{3}$/;

export class InstrumentCatalogValidationError extends Error {
  constructor(code) {
    super(`Instrument catalog semantic validation failed: ${code}`);
    this.name = "InstrumentCatalogValidationError";
    this.code = code;
  }
}

function fail(code) {
  throw new InstrumentCatalogValidationError(code);
}

export function currencyId(code) {
  return `currency:${code.toLowerCase()}`;
}

export function instrumentId(symbol) {
  return `fx:${symbol.toLowerCase().replace("/", "-")}`;
}

function assertUnique(values, code) {
  if (new Set(values).size !== values.length) {
    fail(code);
  }
}

function assertCanonicalOrder(actual, expected, code) {
  if (
    actual.length !== expected.length ||
    actual.some((value, index) => value !== expected[index])
  ) {
    fail(code);
  }
}

function assertAvailability(availability) {
  if (typeof availability !== "object" || availability === null) {
    fail("AVAILABILITY_STATE");
  }
  if (availability.state === "enabled") {
    if (Object.hasOwn(availability, "reason")) {
      fail("AVAILABILITY_REASON");
    }
    return;
  }
  if (availability.state === "unavailable") {
    if (!UNAVAILABLE_REASONS.has(availability.reason)) {
      fail("AVAILABILITY_REASON");
    }
    return;
  }
  if (availability.state === "intentionally_excluded") {
    if (!EXCLUSION_REASONS.has(availability.reason)) {
      fail("AVAILABILITY_REASON");
    }
    return;
  }
  fail("AVAILABILITY_STATE");
}

export function validateInstrumentCatalogSemantics(catalog, options = {}) {
  if (
    catalog?.id !== CATALOG_ID ||
    catalog.schema_version !== SCHEMA_VERSION ||
    catalog.catalog_version !== CATALOG_VERSION ||
    catalog.asset_class !== "fx"
  ) {
    fail("CATALOG_IDENTITY");
  }

  if (!Array.isArray(catalog.currencies)) {
    fail("CURRENCY_SET");
  }
  const currencyCodes = catalog.currencies.map((currency) => currency?.code);
  assertUnique(currencyCodes, "CURRENCY_DUPLICATE");
  assertCanonicalOrder(currencyCodes, APPROVED_CURRENCIES, "CURRENCY_SET");
  const currencyNames = new Map();
  for (const currency of catalog.currencies) {
    if (currency.id !== currencyId(currency.code)) {
      fail("CURRENCY_ID");
    }
    if (typeof currency.display_name !== "string" || currency.display_name.length === 0) {
      fail("CURRENCY_DISPLAY_NAME");
    }
    currencyNames.set(currency.code, currency.display_name);
  }

  if (!Array.isArray(catalog.freshness_policies) || catalog.freshness_policies.length !== 1) {
    fail("FRESHNESS_POLICY_SET");
  }
  const policy = catalog.freshness_policies[0];
  if (
    policy?.id !== FRESHNESS_POLICY_ID ||
    policy.field !== "one_minute_price" ||
    policy.cadence_seconds !== 60 ||
    policy.fresh_max_age_seconds !== 120 ||
    policy.delayed_max_age_seconds !== 900 ||
    policy.stale_excludes_current_rankings !== true
  ) {
    fail("FRESHNESS_POLICY");
  }

  if (!Array.isArray(catalog.instruments)) {
    fail("INSTRUMENT_SET");
  }
  const symbols = catalog.instruments.map((instrument) => instrument?.symbol);
  assertUnique(symbols, "INSTRUMENT_DUPLICATE");

  for (const instrument of catalog.instruments) {
    if (!SYMBOL_PATTERN.test(instrument.symbol)) {
      fail("SYMBOL_FORMAT");
    }
    if (!APPROVED_FX_SYMBOLS.includes(instrument.symbol)) {
      const [base, quote] = instrument.symbol.split("/");
      if (APPROVED_FX_SYMBOLS.includes(`${quote}/${base}`)) {
        fail("SYMBOL_REVERSED");
      }
      fail("SYMBOL_UNAPPROVED");
    }
    if (
      !currencyNames.has(instrument.base_currency) ||
      !currencyNames.has(instrument.quote_currency)
    ) {
      fail("CURRENCY_MEMBERSHIP");
    }
    if (`${instrument.base_currency}/${instrument.quote_currency}` !== instrument.symbol) {
      fail("SYMBOL_COMPONENTS");
    }
    if (instrument.id !== instrumentId(instrument.symbol)) {
      fail("INSTRUMENT_ID");
    }
    if (
      instrument.display_name !==
      `${currencyNames.get(instrument.base_currency)} / ${currencyNames.get(instrument.quote_currency)}`
    ) {
      fail("INSTRUMENT_DISPLAY_NAME");
    }
    if (instrument.freshness_policy_id !== policy.id) {
      fail("FRESHNESS_POLICY_REFERENCE");
    }
    assertAvailability(instrument.availability);
  }

  assertCanonicalOrder(symbols, APPROVED_FX_SYMBOLS, "INSTRUMENT_ORDER");

  if (
    options.requireInitialUnavailable === true &&
    catalog.instruments.some(
      (instrument) =>
        instrument.availability.state !== "unavailable" ||
        instrument.availability.reason !== "provider_approval_pending",
    )
  ) {
    fail("INITIAL_AVAILABILITY");
  }

  return catalog;
}
