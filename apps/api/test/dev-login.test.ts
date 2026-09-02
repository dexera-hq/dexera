import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import productionWorker from "../src";
import devWorker, { isLocalDevelopmentUrl } from "../src/dev";

describe("development login", () => {
  it("recognizes only loopback development URLs", () => {
    expect(isLocalDevelopmentUrl("http://localhost:8787")).toBe(true);
    expect(isLocalDevelopmentUrl("http://127.0.0.1:8787")).toBe(true);
    expect(isLocalDevelopmentUrl("https://api.usedexera.com")).toBe(false);
    expect(isLocalDevelopmentUrl("not-a-url")).toBe(false);
  });

  it("creates a real admin session that can access protected APIs", async () => {
    const login = await devWorker.request("http://localhost:8787/__dev/login", {}, env);

    expect(login.status).toBe(302);
    expect(login.headers.get("location")).toBe("http://localhost:5173/en/app");
    expect(login.headers.get("cache-control")).toBe("no-store");
    const cookie = login.headers.get("set-cookie");
    expect(cookie).toContain("dexera.session_token=");
    const sessionCookie = cookie?.split(";", 1)[0];
    if (!sessionCookie) throw new Error("Expected the development session cookie");

    const access = await devWorker.request(
      "http://localhost:8787/access/me",
      {
        headers: {
          cookie: sessionCookie,
          origin: "http://localhost:5173",
        },
      },
      env,
    );
    expect(access.status).toBe(200);
    await expect(access.json()).resolves.toMatchObject({
      session: {
        user: {
          email: "admin@dev.usedexera.com",
          role: "admin",
          accessStatus: "active",
        },
      },
    });

    const admin = await devWorker.request(
      "http://localhost:8787/admin/waitlist",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: sessionCookie,
          origin: "http://localhost:5173",
        },
        body: "{}",
      },
      env,
    );
    expect(admin.status).toBe(200);
  });

  it("is unavailable from the production entrypoint and non-local origins", async () => {
    const production = await productionWorker.request("http://localhost:8787/__dev/login", {}, env);
    const remote = await devWorker.request("https://api.usedexera.com/__dev/login", {}, env);
    const post = await devWorker.request(
      "http://localhost:8787/__dev/login",
      { method: "POST" },
      env,
    );

    expect(production.status).toBe(404);
    expect(remote.status).toBe(404);
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET");
  });
});
