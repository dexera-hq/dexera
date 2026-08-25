import { afterEach, describe, expect, it, vi } from "vitest";

import { createLocalizedPagesHandler } from "./[locale]";

const fetchAccessConfigMock = vi.fn();
const onRequest = createLocalizedPagesHandler({ fetchAccessConfig: fetchAccessConfigMock });

function binding(response = new Response()) {
  return { fetch: vi.fn().mockResolvedValue(response) } satisfies Pick<Fetcher, "fetch">;
}

afterEach(() => {
  fetchAccessConfigMock.mockReset();
  vi.restoreAllMocks();
});

describe("localized Pages function", () => {
  it("rejects malformed runtime configuration without exposing it", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const invalidOrigin = "https://customer@example.com/secret-token";
    const requestId = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";

    const response = await onRequest({
      env: {
        API: binding(),
        API_ORIGIN: invalidOrigin,
        ASSETS: binding(),
      },
      params: { locale: "en" },
      request: new Request("https://usedexera.com/en", {
        headers: { "x-request-id": requestId },
      }),
    });

    expect(response.status).toBe(503);
    expect(response.headers.get("x-request-id")).toBe(requestId);
    expect(response.headers.get("content-security-policy")).toContain("https://api.usedexera.com");
    expect(fetchAccessConfigMock).not.toHaveBeenCalled();
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain(invalidOrigin);
  });

  it("returns and logs the request ID when SSR throws", async () => {
    const requestId = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fetchAccessConfigMock.mockRejectedValue(new TypeError("customer@example.com secret-token"));

    const response = await onRequest({
      env: {
        API: binding(),
        API_ORIGIN: "https://api.usedexera.com",
        ASSETS: binding(),
      },
      params: { locale: "en" },
      request: new Request("https://example.com/en", {
        headers: { "x-request-id": requestId },
      }),
    });

    expect(response.status).toBe(500);
    expect(response.headers.get("x-request-id")).toBe(requestId);
    expect(response.headers.get("content-security-policy")).toContain(
      "connect-src 'self' https://api.usedexera.com",
    );
    expect(consoleError).toHaveBeenCalledWith({
      event: "request.failed",
      service: "web",
      requestId,
      method: "GET",
      route: "/:locale",
      status: 500,
      errorClass: "TypeError",
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("customer@example.com");
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("secret-token");
  });

  it("adds security headers to redirects", async () => {
    fetchAccessConfigMock.mockResolvedValue({ waitlistEnabled: false });

    const response = await onRequest({
      env: {
        API: binding(),
        API_ORIGIN: "https://api.usedexera.com",
        ASSETS: binding(),
      },
      params: { locale: "fr" },
      request: new Request("https://usedexera.com/fr"),
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://usedexera.com/fr/sign-in");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("adds security headers to upstream failure responses", async () => {
    fetchAccessConfigMock.mockResolvedValue(null);

    const response = await onRequest({
      env: {
        API: binding(),
        API_ORIGIN: "https://api.usedexera.com",
        ASSETS: binding(),
      },
      params: { locale: "en" },
      request: new Request("https://usedexera.com/en"),
    });

    expect(response.status).toBe(502);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("adds security headers to asset fallbacks", async () => {
    const assets = { fetch: vi.fn().mockResolvedValue(new Response("asset")) };
    const response = await onRequest({
      env: {
        API: binding(),
        API_ORIGIN: "https://api.usedexera.com",
        ASSETS: assets,
      },
      params: { locale: "media" },
      request: new Request("https://usedexera.com/media"),
    });

    expect(await response.text()).toBe("asset");
    expect(response.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });
});
