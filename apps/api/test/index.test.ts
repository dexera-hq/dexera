import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

describe("API worker", () => {
  it("returns its health status", async () => {
    const response = await exports.default.fetch("http://example.com/health");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ok", service: "api" });
  });

  it("has a working local D1 binding", async () => {
    const result = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();

    expect(result).toEqual({ ok: 1 });
  });

  it("has a working isolated R2 binding", async () => {
    const key = "tests/storage.txt";
    await env.STORAGE.put(key, "ready");

    await expect(env.STORAGE.get(key).then((object) => object?.text())).resolves.toBe("ready");

    await env.STORAGE.delete(key);
    expect(await env.STORAGE.get(key)).toBeNull();
  });
});
