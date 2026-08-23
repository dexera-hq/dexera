import { describe, expect, it, vi } from "vitest";

import { verifyTurnstile } from "../src/turnstile";
import { mockExternalServices } from "./helpers";

function verify() {
  return verifyTurnstile({ secret: "secret", token: "token", remoteIp: "203.0.113.1" });
}

describe("Turnstile verification", () => {
  it("accepts only an explicit successful response", async () => {
    mockExternalServices();
    await expect(verify()).resolves.toBe(true);
  });

  it.each([{ success: false }, {}, { success: "true" }, null])(
    "fails closed for malformed response %#",
    async (payload) => {
      mockExternalServices();
      vi.mocked(fetch).mockResolvedValueOnce(Response.json(payload));
      await expect(verify()).resolves.toBe(false);
    },
  );

  it("fails closed for invalid JSON and non-success statuses", async () => {
    mockExternalServices();
    vi.mocked(fetch).mockResolvedValueOnce(new Response("not-json", { status: 200 }));
    await expect(verify()).resolves.toBe(false);

    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }));
    await expect(verify()).resolves.toBe(false);
  });

  it("reports provider failures without exposing response payloads", async () => {
    mockExternalServices();
    const onProviderFailure = vi.fn();
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response("customer@example.com secret-token", { status: 503 }),
    );

    await expect(
      verifyTurnstile({
        secret: "secret",
        token: "token",
        remoteIp: "203.0.113.1",
        onProviderFailure,
      }),
    ).resolves.toBe(false);
    expect(onProviderFailure).toHaveBeenCalledWith({
      errorClass: "ProviderResponseError",
      status: 503,
    });
    expect(JSON.stringify(onProviderFailure.mock.calls)).not.toContain("customer@example.com");
  });

  it("reports missing provider configuration but not a missing client token", async () => {
    const onProviderFailure = vi.fn();

    await expect(
      verifyTurnstile({
        secret: "",
        token: "token",
        remoteIp: undefined,
        onProviderFailure,
      }),
    ).resolves.toBe(false);
    expect(onProviderFailure).toHaveBeenCalledWith({ errorClass: "ConfigurationError" });

    onProviderFailure.mockClear();
    await expect(
      verifyTurnstile({
        secret: "secret",
        token: undefined,
        remoteIp: undefined,
        onProviderFailure,
      }),
    ).resolves.toBe(false);
    expect(onProviderFailure).not.toHaveBeenCalled();
  });
});
