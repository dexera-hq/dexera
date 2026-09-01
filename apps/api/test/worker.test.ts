import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import worker, { type Bindings } from "../src";
import { workerConfigurationFrom } from "../src/configuration";
import { mockExternalServices, workerFetch } from "./helpers";

describe("API worker", () => {
  beforeEach(() => mockExternalServices());

  it("returns its health status", async () => {
    const response = await workerFetch("/health");

    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/u);
    await expect(response.json()).resolves.toEqual({ status: "ok", service: "api" });
  });

  it("reports D1 readiness", async () => {
    const response = await workerFetch("/ready");

    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/u);
    await expect(response.json()).resolves.toEqual({
      status: "ready",
      service: "api",
      dependencies: { d1: "ok" },
    });
  });

  it("fails readiness closed without leaking database errors", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const requestId = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";
    const prepare = vi.spyOn(env.DB, "prepare").mockImplementation(() => {
      throw new Error("customer@example.com database-secret");
    });
    const response = await worker.request(
      "/ready",
      { headers: { "x-request-id": requestId } },
      env,
    );
    prepare.mockRestore();

    expect(response.status).toBe(503);
    expect(response.headers.get("x-request-id")).toBe(requestId);
    await expect(response.json()).resolves.toEqual({ error: "service_unavailable" });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("database-secret");
  });

  it("rejects malformed runtime configuration before route initialization", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secret = "customer@example.com-secret";
    const response = await worker.request("/health", {}, {
      ...env,
      BETTER_AUTH_SECRET: secret,
      WAITLIST_ENABLED: "sometimes",
    } satisfies Bindings);

    expect(response.status).toBe(503);
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/u);
    await expect(response.json()).resolves.toEqual({ error: "service_unavailable" });
    expect(consoleError).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "request.failed",
        service: "api",
        status: 503,
        errorClass: "ConfigurationError",
      }),
    );
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(secret);
  });

  it("retains an explicit Resend API override in runtime configuration", () => {
    expect(workerConfigurationFrom({ RESEND_API_URL: "http://127.0.0.1:8790" })).toMatchObject({
      RESEND_API_URL: "http://127.0.0.1:8790",
    });
  });

  it("propagates valid request IDs and replaces malformed values", async () => {
    const requestId = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";
    const correlated = await workerFetch("/health", {
      headers: { "x-request-id": requestId },
    });
    const replaced = await workerFetch("/health", {
      headers: { "x-request-id": "customer@example.com" },
    });

    expect(correlated.headers.get("x-request-id")).toBe(requestId);
    expect(replaced.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/u);
    expect(replaced.headers.get("x-request-id")).not.toBe("customer@example.com");
  });

  it("allows and exposes the correlation header through CORS", async () => {
    const response = await workerFetch("/health", {
      method: "OPTIONS",
      headers: {
        origin: "http://localhost:5173",
        "access-control-request-method": "GET",
        "access-control-request-headers": "x-request-id",
      },
    });

    expect(response.headers.get("access-control-allow-headers")).toContain("x-request-id");
    expect(response.headers.get("access-control-expose-headers")).toContain("x-request-id");
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("fails closed when the waitlist flag is malformed", async () => {
    const response = await workerFetch("/access/config");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ waitlistEnabled: true });
  });

  it.each(["/admin/waitlist", "/admin/waitlist/export"])("protects %s", async (path) => {
    const response = await workerFetch(path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(401);
  });

  it("rejects untrusted custom unsafe requests before route handling", async () => {
    const response = await workerFetch("/waitlist", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
        "sec-fetch-site": "cross-site",
      },
      body: JSON.stringify({
        email: "blocked@example.com",
        locale: "en",
        turnstileToken: "valid-token",
      }),
    });

    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).not.toBe(
      "https://attacker.example",
    );
    await expect(response.json()).resolves.toEqual({ error: "forbidden" });
    await expect(
      env.DB.prepare("SELECT id FROM waitlist_entry WHERE email = ?")
        .bind("blocked@example.com")
        .first(),
    ).resolves.toBeNull();
  });

  it("allows trusted custom unsafe requests", async () => {
    const email = `trusted-${crypto.randomUUID()}@example.com`;
    const response = await workerFetch("/waitlist", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:5173",
        "sec-fetch-site": "same-site",
      },
      body: JSON.stringify({ email, locale: "en", turnstileToken: "valid-token" }),
    });

    expect(response.status).toBe(200);
    await expect(
      env.DB.prepare("SELECT email FROM waitlist_entry WHERE email = ?").bind(email).first(),
    ).resolves.toEqual({ email });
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
