import { CURRENCY_CODES, ROOT_KEYS } from "./catalog-contract-values";
import { validateCurrency, validateInstrument, validatePolicy } from "./catalog-entry-validation";
import {
  assertArray,
  assertExactKeys,
  assertRecord,
  assertUnique,
  fail,
} from "./catalog-validation";
import {
  APPROVED_FX_SYMBOLS,
  FRESHNESS_POLICY_IDS,
  type InstrumentCatalog,
} from "../../../../../../contracts/generated/typescript/contracts";

export function parseInstrumentCatalog(value: unknown): InstrumentCatalog {
  const catalog = assertRecord(value, "root");
  assertExactKeys(catalog, ROOT_KEYS, "root");
  if (
    catalog.id !== "catalog:fx-mvp:v1" ||
    catalog.schema_version !== "1.0.0" ||
    catalog.catalog_version !== "1.0.0" ||
    catalog.asset_class !== "fx"
  ) {
    fail("root identifiers or versions are not supported");
  }

  const currencies = assertArray(catalog.currencies, CURRENCY_CODES.length, "currencies").map(
    validateCurrency,
  );
  assertUnique(
    currencies.map(({ id }) => id),
    "currency ids",
  );
  assertUnique(
    currencies.map(({ code }) => code),
    "currency codes",
  );

  const freshnessPolicies = assertArray(
    catalog.freshness_policies,
    FRESHNESS_POLICY_IDS.length,
    "freshness_policies",
  ).map(validatePolicy);

  const instruments = assertArray(
    catalog.instruments,
    APPROVED_FX_SYMBOLS.length,
    "instruments",
  ).map(validateInstrument);
  assertUnique(
    instruments.map(({ id }) => id),
    "instrument ids",
  );
  assertUnique(
    instruments.map(({ symbol }) => symbol),
    "instrument symbols",
  );

  return {
    id: "catalog:fx-mvp:v1",
    schema_version: "1.0.0",
    catalog_version: "1.0.0",
    asset_class: "fx",
    currencies,
    freshness_policies: freshnessPolicies,
    instruments,
  };
}

export type CatalogInstrument = InstrumentCatalog["instruments"][number];
