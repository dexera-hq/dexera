import {
  CURRENCY_CODES,
  CURRENCY_KEYS,
  EXCLUDED_REASONS,
  INSTRUMENT_KEYS,
  POLICY_KEYS,
  UNAVAILABLE_REASONS,
} from "./catalog-contract-values";
import {
  assertExactKeys,
  assertNonEmptyString,
  assertOneOf,
  assertRecord,
  fail,
} from "./catalog-validation";
import {
  APPROVED_FX_SYMBOLS,
  FRESHNESS_POLICY_IDS,
  type InstrumentCatalog,
} from "../../../../../../contracts/generated/typescript/contracts";

function validateCurrency(value: unknown, index: number) {
  const field = `currencies[${String(index)}]`;
  const currency = assertRecord(value, field);
  assertExactKeys(currency, CURRENCY_KEYS, field);
  assertOneOf(currency.code, CURRENCY_CODES, `${field}.code`);
  if (currency.id !== `currency:${currency.code.toLowerCase()}`) {
    fail(`${field}.id does not match its code`);
  }
  assertNonEmptyString(currency.display_name, `${field}.display_name`);
  return currency as InstrumentCatalog["currencies"][number];
}

function validatePolicy(value: unknown, index: number) {
  const field = `freshness_policies[${String(index)}]`;
  const policy = assertRecord(value, field);
  assertExactKeys(policy, POLICY_KEYS, field);
  if (
    policy.id !== FRESHNESS_POLICY_IDS[0] ||
    policy.field !== "one_minute_price" ||
    policy.cadence_seconds !== 60 ||
    policy.fresh_max_age_seconds !== 120 ||
    policy.delayed_max_age_seconds !== 900 ||
    policy.stale_excludes_current_rankings !== true
  ) {
    fail(`${field} does not match the supported policy`);
  }
  return policy as InstrumentCatalog["freshness_policies"][number];
}

function validateAvailability(value: unknown, field: string) {
  const availability = assertRecord(value, field);
  if (availability.state === "enabled") {
    assertExactKeys(availability, ["state"], field);
    return availability as { state: "enabled" };
  }
  if (availability.state === "unavailable") {
    assertExactKeys(availability, ["state", "reason"], field);
    assertOneOf(availability.reason, UNAVAILABLE_REASONS, `${field}.reason`);
    return availability as Extract<
      InstrumentCatalog["instruments"][number]["availability"],
      { state: "unavailable" }
    >;
  }
  if (availability.state === "intentionally_excluded") {
    assertExactKeys(availability, ["state", "reason"], field);
    assertOneOf(availability.reason, EXCLUDED_REASONS, `${field}.reason`);
    return availability as Extract<
      InstrumentCatalog["instruments"][number]["availability"],
      { state: "intentionally_excluded" }
    >;
  }
  fail(`${field}.state is not supported`);
}

function validateInstrument(value: unknown, index: number) {
  const field = `instruments[${String(index)}]`;
  const instrument = assertRecord(value, field);
  assertExactKeys(instrument, INSTRUMENT_KEYS, field);
  assertOneOf(instrument.symbol, APPROVED_FX_SYMBOLS, `${field}.symbol`);
  const base = instrument.symbol.slice(0, 3);
  const quote = instrument.symbol.slice(4);
  if (
    instrument.id !== `fx:${base.toLowerCase()}-${quote.toLowerCase()}` ||
    instrument.base_currency !== base ||
    instrument.quote_currency !== quote
  ) {
    fail(`${field} identifiers do not match its symbol`);
  }
  assertNonEmptyString(instrument.display_name, `${field}.display_name`);
  const availability = validateAvailability(instrument.availability, `${field}.availability`);
  if (instrument.freshness_policy_id !== FRESHNESS_POLICY_IDS[0]) {
    fail(`${field}.freshness_policy_id is not supported`);
  }
  return { ...instrument, availability } as InstrumentCatalog["instruments"][number];
}

export { validateCurrency, validateInstrument, validatePolicy };
