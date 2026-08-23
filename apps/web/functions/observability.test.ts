import { afterEach, describe, expect, it, vi } from "vitest";

import { logPagesFailure, requestIdFor, withRequestId } from "./observability";

afterEach(() => vi.restoreAllMocks());

describe("Pages observability", () => {
  it("preserves valid request IDs and replaces malformed values", () => {
    const valid = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";
    expect(
      requestIdFor(new Request("https://example.com/en", { headers: { "x-request-id": valid } })),
    ).toBe(valid);
    expect(
      requestIdFor(
        new Request("https://example.com/en", {
          headers: { "x-request-id": "customer@example.com" },
        }),
      ),
    ).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("adds the request ID without changing the response", async () => {
    const response = withRequestId(new Response("unavailable", { status: 502 }), "request-id");

    expect(response.status).toBe(502);
    expect(response.headers.get("x-request-id")).toBe("request-id");
    await expect(response.text()).resolves.toBe("unavailable");
  });

  it("emits only allowlisted failure fields", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secret = "Bearer secret-token customer@example.com";

    logPagesFailure({
      event: "provider.failed",
      requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      method: "get",
      route: "/access/config",
      status: 503,
      provider: "dexera-api",
      error: new Error(secret),
    });

    expect(consoleError).toHaveBeenCalledWith({
      event: "provider.failed",
      service: "web",
      requestId: "f81d4fae-7dec-11d0-a765-00a0c91e6bf6",
      method: "GET",
      route: "/access/config",
      status: 503,
      provider: "dexera-api",
      errorClass: "Error",
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(secret);
  });
});
