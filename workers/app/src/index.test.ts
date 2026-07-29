import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { createMarketJob, handleRequest, isMarketJob } from "./index";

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
