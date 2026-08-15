import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { mockExternalServices, workerFetch } from "./helpers";

describe("API worker", () => {
  beforeEach(() => mockExternalServices());

  it("returns its health status", async () => {
    const response = await workerFetch("/health");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ok", service: "api" });
  });

  it("fails closed when the waitlist flag is malformed", async () => {
    const response = await workerFetch("/access/config");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ waitlistEnabled: true });
  });

  it("protects admin endpoints", async () => {
    const response = await workerFetch("/admin/waitlist");

    expect(response.status).toBe(401);
  });

  it("enforces the configured rate limits", async () => {
    const waitlistResults = [];
    const waitlistKey = `test-waitlist-${crypto.randomUUID()}`;
    for (let index = 0; index < 6; index += 1) {
      waitlistResults.push(await env.WAITLIST_RATE_LIMIT.limit({ key: waitlistKey }));
    }
    expect(waitlistResults.slice(0, 5).every((result) => result.success)).toBe(true);
    expect(waitlistResults[5]?.success).toBe(false);

    const authResults = [];
    const authKey = `test-auth-${crypto.randomUUID()}`;
    for (let index = 0; index < 11; index += 1) {
      authResults.push(await env.AUTH_RATE_LIMIT.limit({ key: authKey }));
    }
    expect(authResults.slice(0, 10).every((result) => result.success)).toBe(true);
    expect(authResults[10]?.success).toBe(false);
  });

  it("has isolated D1 and R2 bindings", async () => {
    await expect(env.DB.prepare("SELECT 1 AS ok").first()).resolves.toEqual({ ok: 1 });
    const key = "tests/storage.txt";
    await env.STORAGE.put(key, "ready");
    await expect(env.STORAGE.get(key).then((object) => object?.text())).resolves.toBe("ready");
    await env.STORAGE.delete(key);
    expect(await env.STORAGE.get(key)).toBeNull();
  });
});
