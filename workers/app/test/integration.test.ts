import { env, exports } from "cloudflare:workers";
import {
  createExecutionContext,
  createMessageBatch,
  getQueueResult,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { FX_INSTRUMENT_CATALOG } from "../../../contracts/generated/typescript/contracts";
import validationReceipt from "../../../fixtures/provider/v1/provider-batch-validation-receipt.json";
import worker, { createMarketJob } from "../src/index";

describe("Worker foundation", () => {
  it("negotiates the locale-neutral root without affecting localized assets", async () => {
    const root = await exports.default.fetch("https://dexera.local/?from=root", {
      headers: { "accept-language": "fr-CA" },
      redirect: "manual",
    });
    expect(root.status).toBe(307);
    expect(root.headers.get("location")).toBe("https://dexera.local/fr-FR/?from=root");
    expect(root.headers.get("cache-control")).toBe("private, no-store");
  });

  it("serves the private same-origin health envelope", async () => {
    const response = await exports.default.fetch("https://dexera.local/api/v1/health");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      schema_version: "1.0.0",
      data: { status: "ok", environment: "local" },
    });
  });

  it("serves the canonical catalog through the private same-origin API", async () => {
    const response = await exports.default.fetch("https://dexera.local/api/v1/catalog");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, max-age=300");
    expect(response.headers.get("x-dexera-cache-version")).toBe("v1");
    await expect(response.json()).resolves.toEqual(FX_INSTRUMENT_CATALOG);
  });

  it("serves a safe batch-validation receipt through the private same-origin API", async () => {
    const response = await exports.default.fetch("https://dexera.local/api/v1/batch-validation");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const receipt: unknown = await response.json();
    if (
      typeof receipt !== "object" ||
      receipt === null ||
      !("correlation_id" in receipt) ||
      typeof receipt.correlation_id !== "string"
    ) {
      throw new Error("Batch-validation receipt requires a correlation ID");
    }
    expect(receipt).toEqual({
      ...validationReceipt,
      correlation_id: receipt.correlation_id,
    });
    expect(receipt.correlation_id).toEqual(expect.any(String));
    expect(receipt).not.toHaveProperty("source");
    expect(receipt).not.toHaveProperty("licensing");
    expect(receipt).not.toHaveProperty("instruments");
  });

  it("provides disposable D1, R2, and Durable Object bindings", async () => {
    await env.DB.exec("CREATE TABLE IF NOT EXISTS smoke (id TEXT PRIMARY KEY)");
    await env.DB.prepare("INSERT INTO smoke (id) VALUES (?)").bind("foundation").run();
    const row = await env.DB.prepare("SELECT id FROM smoke").first<{ id: string }>();
    expect(row?.id).toBe("foundation");

    await env.RAW_DATA.put("fixtures/smoke.txt", "licensed-safe");
    expect(await (await env.RAW_DATA.get("fixtures/smoke.txt"))?.text()).toBe("licensed-safe");

    const coordinator = env.MARKET_COORDINATOR.getByName("market");
    const response = await coordinator.fetch("https://coordinator.local/");
    await expect(response.json()).resolves.toMatchObject({ state: "foundation" });
  });

  it("rejects Durable Object state that violates its storage contract", async () => {
    const coordinator = env.MARKET_COORDINATOR.getByName("invalid-state");
    await runInDurableObject(coordinator, async (instance, state) => {
      await state.storage.put("updates", "corrupt");
      const response = await instance.fetch();
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({
        schema_version: "1.0.0",
        code: "storage_contract_violation",
        details: {},
      });
    });
  });

  it("acknowledges valid queue contracts and retries invalid payloads", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const batch = createMessageBatch("dexera-market-jobs-local", [
      {
        id: "valid",
        timestamp: new Date("2026-07-29T12:34:00.000Z"),
        attempts: 1,
        body: createMarketJob(Date.parse("2026-07-29T12:34:00.000Z"), "local"),
      },
      {
        id: "invalid",
        timestamp: new Date("2026-07-29T12:34:00.000Z"),
        attempts: 1,
        body: { schema_version: "0.0.0" },
      },
    ]);
    const context = createExecutionContext();

    await worker.queue?.(batch, env, context);
    await expect(getQueueResult(batch, context)).resolves.toMatchObject({
      explicitAcks: ["valid"],
      retryMessages: [{ msgId: "invalid" }],
    });
    expect(error).toHaveBeenCalledWith(
      "Rejected a queue message that does not match the MarketJob contract.",
    );
    error.mockRestore();
  });
});
