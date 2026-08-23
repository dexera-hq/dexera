import { afterEach, describe, expect, it, vi } from "vitest";

const { fetchAccessConfigMock } = vi.hoisted(() => ({ fetchAccessConfigMock: vi.fn() }));

vi.mock("./access-config", () => ({ fetchAccessConfig: fetchAccessConfigMock }));

import { onRequest } from "./[locale]";

afterEach(() => {
  fetchAccessConfigMock.mockReset();
  vi.restoreAllMocks();
});

describe("localized Pages function", () => {
  it("returns and logs the request ID when SSR throws", async () => {
    const requestId = "f81d4fae-7dec-11d0-a765-00a0c91e6bf6";
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fetchAccessConfigMock.mockRejectedValue(new TypeError("customer@example.com secret-token"));

    const response = await onRequest({
      env: {
        API: { fetch: vi.fn() } as unknown as Fetcher,
        ASSETS: { fetch: vi.fn() } as unknown as Fetcher,
      },
      params: { locale: "en" },
      request: new Request("https://example.com/en", {
        headers: { "x-request-id": requestId },
      }),
    });

    expect(response.status).toBe(500);
    expect(response.headers.get("x-request-id")).toBe(requestId);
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
});
