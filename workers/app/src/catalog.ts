import { FX_INSTRUMENT_CATALOG } from "../../../contracts/generated/typescript/contracts";
import { apiError, jsonResponse } from "./http";

export type InstrumentCatalogProvider = () => unknown;

const CACHE_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CANONICAL_INSTRUMENT_CATALOG_JSON = JSON.stringify(FX_INSTRUMENT_CATALOG);
const defaultInstrumentCatalog: InstrumentCatalogProvider = () => FX_INSTRUMENT_CATALOG;

function isCacheVersion(value: unknown): value is string {
  return typeof value === "string" && CACHE_VERSION_PATTERN.test(value);
}

export function handleCatalogRequest(
  request: Request,
  cacheVersion: unknown,
  requestId: () => string,
  instrumentCatalog: InstrumentCatalogProvider = defaultInstrumentCatalog,
): Response {
  if (request.method !== "GET") {
    return apiError(
      "method_not_allowed",
      "The catalog endpoint only accepts GET requests.",
      405,
      requestId(),
      { allow: "GET" },
    );
  }

  if (!isCacheVersion(cacheVersion)) {
    return apiError(
      "configuration_error",
      "The catalog cache metadata is not configured correctly.",
      500,
      requestId(),
    );
  }

  let runtimeCatalog: unknown;
  try {
    runtimeCatalog = instrumentCatalog();
  } catch {
    return catalogUnavailable(requestId());
  }

  if (runtimeCatalog === null || runtimeCatalog === undefined) {
    return catalogUnavailable(requestId());
  }

  let serializedCatalog: string | undefined;
  try {
    serializedCatalog = JSON.stringify(runtimeCatalog);
  } catch {
    serializedCatalog = undefined;
  }
  if (serializedCatalog !== CANONICAL_INSTRUMENT_CATALOG_JSON) {
    return apiError(
      "catalog_contract_violation",
      "The instrument catalog does not match the supported contract.",
      500,
      requestId(),
    );
  }

  return jsonResponse(CANONICAL_INSTRUMENT_CATALOG_JSON, {
    headers: {
      "cache-control": "private, max-age=300",
      "x-dexera-cache-version": cacheVersion,
    },
  });
}

function catalogUnavailable(requestId: string): Response {
  return apiError(
    "catalog_unavailable",
    "The instrument catalog is temporarily unavailable.",
    503,
    requestId,
  );
}
