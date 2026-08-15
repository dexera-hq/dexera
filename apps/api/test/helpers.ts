import { exports } from "cloudflare:workers";
import { vi } from "vitest";

const fetchSpy = vi.spyOn(globalThis, "fetch");

export function mockExternalServices({ turnstileSuccess = true } = {}) {
  fetchSpy.mockReset();
  fetchSpy.mockImplementation(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://challenges.cloudflare.com/turnstile/")) {
      return Response.json({ success: turnstileSuccess });
    }
    if (url.startsWith("https://api.resend.com/")) {
      return Response.json({ id: "email_test" });
    }
    throw new Error(`Unexpected external request: ${url}`);
  });
}

export function workerFetch(path: string, init?: RequestInit) {
  return exports.default.fetch(`http://example.com${path}`, init);
}
