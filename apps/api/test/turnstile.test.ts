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
});
