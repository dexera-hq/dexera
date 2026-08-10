import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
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
