import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { FX_INSTRUMENT_CATALOG } from "../../../contracts/generated/typescript/contracts";
import { createMarketJob, handleRequest, isMarketJob, negotiateLocale } from "./index";

const REQUEST_ID = "00000000-0000-4000-8000-000000000000";

describe("MarketJob contract", () => {
  it("creates one deterministic, valid universe job for a scheduled minute", () => {
    const job = createMarketJob(Date.parse("2026-07-29T12:34:00.000Z"), "local");
    expect(job).toEqual({
      id: "market-job:2026-07-29T12:34",
      schema_version: "1.0.0",
      kind: "ingest_universe",
      scheduled_at: "2026-07-29T12:34:00.000Z",
      correlation_id: "minute:2026-07-29T12:34",
      idempotency_key: "ingest-universe:2026-07-29T12:34",
      attempt: 1,
      environment: "local",
      expected_instruments: [],
      algorithm_version: "foundation-v1",
    });
    expect(isMarketJob(job)).toBe(true);
  });

  it("rejects malformed, ambiguous, and unexpected queue payloads", () => {
    const valid = createMarketJob(Date.parse("2026-07-29T12:34:00.000Z"), "local");
    expect(isMarketJob({ ...valid, environment: "unknown" })).toBe(false);
    expect(isMarketJob({ ...valid, scheduled_at: "not-a-timestamp" })).toBe(false);
    expect(isMarketJob({ ...valid, scheduled_at: "2026-02-31T12:34:00.000Z" })).toBe(false);
    expect(isMarketJob({ ...valid, expected_instruments: ["EURUSD"] })).toBe(false);
    expect(isMarketJob({ ...valid, payload: {}, payload_ref: "v1/payload.json" })).toBe(false);
    expect(isMarketJob({ ...valid, unexpected: true })).toBe(false);
  });

  it("rejects a non-finite schedule timestamp", () => {
    expect(() => createMarketJob(Number.NaN, "local")).toThrow(
      "scheduledAt must be a finite Unix timestamp",
    );
  });
});

describe("private API boundary", () => {
  it("produces a deterministic versioned health envelope with safe headers", async () => {
    const response = await handleRequest(new Request("https://dexera.local/api/v1/health"), env, {
      now: () => new Date("2026-07-29T12:34:01.000Z"),
      requestId: () => REQUEST_ID,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    await expect(response.json()).resolves.toEqual({
      id: "health:local",
      schema_version: "1.0.0",
      generated_at: "2026-07-29T12:34:01.000Z",
      data: {
        status: "ok",
        environment: "local",
        bindings: ["d1", "r2", "queue", "durable-object", "cache", "cron", "assets"],
      },
    });
  });

  it("returns versioned errors for invalid methods, routes, and configuration", async () => {
    const services = { requestId: () => REQUEST_ID };
    const methodResponse = await handleRequest(
      new Request("https://dexera.local/api/v1/health", { method: "POST" }),
      env,
      services,
    );
    expect(methodResponse.status).toBe(405);
    expect(methodResponse.headers.get("allow")).toBe("GET");
    await expect(methodResponse.json()).resolves.toEqual({
      schema_version: "1.0.0",
      code: "method_not_allowed",
      message: "The health endpoint only accepts GET requests.",
      request_id: REQUEST_ID,
      details: {},
    });

    const routeResponse = await handleRequest(
      new Request("https://dexera.local/api/v1/missing"),
      env,
      services,
    );
    expect(routeResponse.status).toBe(404);
    await expect(routeResponse.json()).resolves.toMatchObject({
      schema_version: "1.0.0",
      code: "not_found",
      request_id: REQUEST_ID,
    });

    const configurationResponse = await handleRequest(
      new Request("https://dexera.local/api/v1/health"),
      { ASSETS: env.ASSETS, DEXERA_ENV: "invalid" },
      services,
    );
    expect(configurationResponse.status).toBe(500);
    await expect(configurationResponse.json()).resolves.toMatchObject({
      schema_version: "1.0.0",
      code: "configuration_error",
      request_id: REQUEST_ID,
      details: {},
    });

    const missingBindingResponse = await handleRequest(
      new Request("https://dexera.local/api/v1/health"),
      {
        ASSETS: env.ASSETS,
        DB: env.DB,
        RAW_DATA: env.RAW_DATA,
        MARKET_COORDINATOR: env.MARKET_COORDINATOR,
        DEXERA_ENV: "local",
        CACHE_VERSION: "v1",
      },
      services,
    );
    expect(missingBindingResponse.status).toBe(500);
    await expect(missingBindingResponse.json()).resolves.toMatchObject({
      schema_version: "1.0.0",
      code: "configuration_error",
      request_id: REQUEST_ID,
      details: {},
    });
  });
});

describe("instrument catalog route", () => {
  it("returns the generated catalog with stable bytes, ordering, and private cache metadata", async () => {
    const request = new Request("https://dexera.local/api/v1/catalog");
    const firstResponse = await handleRequest(request, env, {
      requestId: () => REQUEST_ID,
    });
    const trailingSlashResponse = await handleRequest(
      new Request("https://dexera.local/api/v1/catalog/"),
      env,
      { requestId: () => REQUEST_ID },
    );

    expect(firstResponse.status).toBe(200);
    expect(firstResponse.headers.get("cache-control")).toBe("private, max-age=300");
    expect(firstResponse.headers.get("x-dexera-cache-version")).toBe("v1");
    expect(firstResponse.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(firstResponse.headers.get("x-content-type-options")).toBe("nosniff");

    const firstBody = await firstResponse.text();
    const trailingSlashBody = await trailingSlashResponse.text();
    expect(firstBody).toBe(JSON.stringify(FX_INSTRUMENT_CATALOG));
    expect(trailingSlashBody).toBe(firstBody);

    const catalog = JSON.parse(firstBody) as {
      instruments: { symbol: string }[];
    };
    const symbols = catalog.instruments.map(({ symbol }) => symbol);
    expect(symbols).toEqual([...symbols].sort());
  });

  it("rejects unsupported methods before reading the catalog", async () => {
    const instrumentCatalog = vi.fn(() => FX_INSTRUMENT_CATALOG);
    const response = await handleRequest(
      new Request("https://dexera.local/api/v1/catalog", { method: "POST" }),
      env,
      { instrumentCatalog, requestId: () => REQUEST_ID },
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(instrumentCatalog).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({
      schema_version: "1.0.0",
      code: "method_not_allowed",
      message: "The catalog endpoint only accepts GET requests.",
      request_id: REQUEST_ID,
      details: {},
    });
  });

  it("returns a non-cacheable unavailable error for absent or failed catalog providers", async () => {
    const providers = [
      () => undefined,
      () => {
        throw new Error("provider details must not escape");
      },
    ];

    for (const instrumentCatalog of providers) {
      const response = await handleRequest(
        new Request("https://dexera.local/api/v1/catalog"),
        env,
        { instrumentCatalog, requestId: () => REQUEST_ID },
      );
      expect(response.status).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      await expect(response.json()).resolves.toEqual({
        schema_version: "1.0.0",
        code: "catalog_unavailable",
        message: "The instrument catalog is temporarily unavailable.",
        request_id: REQUEST_ID,
        details: {},
      });
    }
  });

  it("rejects contract drift and serialization failures without leaking runtime data", async () => {
    const schemaDrift = JSON.parse(JSON.stringify(FX_INSTRUMENT_CATALOG)) as Record<
      string,
      unknown
    >;
    schemaDrift.schema_version = "0.0.0";

    const unexpectedField = JSON.parse(JSON.stringify(FX_INSTRUMENT_CATALOG)) as {
      instruments: Record<string, unknown>[];
    };
    const firstInstrument = unexpectedField.instruments[0];
    if (!firstInstrument) {
      throw new Error("The canonical catalog must contain instruments");
    }
    firstInstrument.vendor_symbol = "vendor-secret-symbol";

    const circular: Record<string, unknown> = {};
    circular.self = circular;

    for (const runtimeCatalog of [schemaDrift, unexpectedField, circular]) {
      const response = await handleRequest(
        new Request("https://dexera.local/api/v1/catalog"),
        env,
        {
          instrumentCatalog: () => runtimeCatalog,
          requestId: () => REQUEST_ID,
        },
      );
      expect(response.status).toBe(500);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.text();
      expect(body).not.toContain("vendor-secret-symbol");
      expect(JSON.parse(body)).toEqual({
        schema_version: "1.0.0",
        code: "catalog_contract_violation",
        message: "The instrument catalog does not match the supported contract.",
        request_id: REQUEST_ID,
        details: {},
      });
    }
  });

  it("rejects unsafe cache metadata without reading or exposing the catalog", async () => {
    const instrumentCatalog = vi.fn(() => FX_INSTRUMENT_CATALOG);
    const response = await handleRequest(
      new Request("https://dexera.local/api/v1/catalog"),
      { ASSETS: env.ASSETS, CACHE_VERSION: "invalid cache version" },
      { instrumentCatalog, requestId: () => REQUEST_ID },
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-dexera-cache-version")).toBeNull();
    expect(instrumentCatalog).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      schema_version: "1.0.0",
      code: "configuration_error",
      request_id: REQUEST_ID,
      details: {},
    });
  });
});

describe("locale entry boundary", () => {
  it("prefers a valid explicit cookie over weighted browser languages", () => {
    const request = new Request("https://dexera.local/", {
      headers: {
        cookie: "unrelated=1; dexera_locale=fr-FR",
        "accept-language": "en-US;q=1, fr-FR;q=0.5",
      },
    });
    expect(negotiateLocale(request)).toBe("fr-FR");
  });

  it("matches weighted exact and regional language ranges", () => {
    expect(
      negotiateLocale(
        new Request("https://dexera.local/", {
          headers: { "accept-language": "en-GB;q=0.5, fr-CA;q=0.9" },
        }),
      ),
    ).toBe("fr-FR");
    expect(
      negotiateLocale(
        new Request("https://dexera.local/", {
          headers: { "accept-language": "fr-FR;q=0, en-GB;q=0.8" },
        }),
      ),
    ).toBe("en-US");
  });

  it("falls back safely for malformed, unsupported, and oversized preferences", () => {
    expect(
      negotiateLocale(
        new Request("https://dexera.local/", {
          headers: { cookie: "dexera_locale=%E0%A4%A", "accept-language": "not a locale;q=nope" },
        }),
      ),
    ).toBe("en-US");
    expect(
      negotiateLocale(
        new Request("https://dexera.local/", {
          headers: { "accept-language": "de-DE, es-ES;q=0.8" },
        }),
      ),
    ).toBe("en-US");
    expect(
      negotiateLocale(
        new Request("https://dexera.local/", {
          headers: { "accept-language": `fr-FR,${"x".repeat(1024)}` },
        }),
      ),
    ).toBe("en-US");
  });

  it("redirects only the root with private cache headers and preserves query state", async () => {
    const assetFetch = vi.fn(() => Promise.resolve(new Response("asset")));
    const bindings = { ASSETS: { fetch: assetFetch } } as unknown as Parameters<
      typeof handleRequest
    >[1];
    const response = await handleRequest(
      new Request("https://dexera.local/?view=movers", {
        headers: { "accept-language": "fr-CA" },
      }),
      bindings,
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://dexera.local/fr-FR/?view=movers");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Cookie, Accept-Language");
    expect(assetFetch).not.toHaveBeenCalled();

    const localizedRequest = new Request("https://dexera.local/fr-FR/ui/?view=movers");
    const localizedResponse = await handleRequest(localizedRequest, bindings);
    expect(await localizedResponse.text()).toBe("asset");
    expect(assetFetch).toHaveBeenCalledWith(localizedRequest);
  });
});
