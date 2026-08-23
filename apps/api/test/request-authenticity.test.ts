import { describe, expect, it } from "vitest";

import { isAllowedOrigin, isAuthenticCustomRequest } from "../src/http";

const WEB_ORIGIN = "https://usedexera.com";

function request(headers: HeadersInit = {}, method = "POST", path = "/waitlist") {
  return new Request(`https://api.usedexera.com${path}`, { headers, method });
}

describe("custom request authenticity", () => {
  it.each([
    ["trusted origin", { origin: WEB_ORIGIN }, true],
    ["trusted referer fallback", { referer: `${WEB_ORIGIN}/en/app` }, true],
    ["same-site browser request", { origin: WEB_ORIGIN, "sec-fetch-site": "same-site" }, true],
    [
      "same-site sibling",
      { origin: "https://preview.usedexera.com", "sec-fetch-site": "same-site" },
      false,
    ],
    ["cross-site Fetch Metadata", { origin: WEB_ORIGIN, "sec-fetch-site": "cross-site" }, false],
    ["direct browser request", { "sec-fetch-site": "none" }, false],
    ["malformed Fetch Metadata", { origin: WEB_ORIGIN, "sec-fetch-site": "unexpected" }, false],
    ["null origin", { origin: "null" }, false],
    ["malformed origin", { origin: "not-an-origin" }, false],
    ["malformed referer", { referer: "not-a-url" }, false],
    ["browser request without provenance", { "sec-fetch-site": "same-site" }, false],
    ["headerless non-browser request", {}, true],
  ] as const)("handles %s", (_name, headers, expected) => {
    expect(isAuthenticCustomRequest(request(headers), WEB_ORIGIN)).toBe(expected);
  });

  it("does not apply to safe methods or Better Auth routes", () => {
    expect(
      isAuthenticCustomRequest(request({ origin: "https://evil.example" }, "GET"), WEB_ORIGIN),
    ).toBe(true);
    expect(
      isAuthenticCustomRequest(
        request(
          { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
          "POST",
          "/api/auth/sign-in/email",
        ),
        WEB_ORIGIN,
      ),
    ).toBe(true);
  });

  it.each(["POST", "PUT", "PATCH", "DELETE"])("covers the unsafe %s method", (method) => {
    expect(
      isAuthenticCustomRequest(request({ origin: "https://attacker.example" }, method), WEB_ORIGIN),
    ).toBe(false);
  });

  it("allows alternate loopback origins only for loopback configurations", () => {
    expect(isAllowedOrigin("http://127.0.0.1:4173", "http://localhost:5173")).toBe(true);
    expect(isAllowedOrigin("http://localhost:5173", WEB_ORIGIN)).toBe(false);
    expect(isAllowedOrigin("https://localhost:5173", "http://localhost:5173")).toBe(false);

    expect(
      isAuthenticCustomRequest(
        request({ origin: "http://127.0.0.1:4173", "sec-fetch-site": "cross-site" }),
        "http://localhost:5173",
      ),
    ).toBe(true);
    expect(
      isAuthenticCustomRequest(
        request({ referer: "http://127.0.0.1:4173/en", "sec-fetch-site": "cross-site" }),
        "http://localhost:5173",
      ),
    ).toBe(true);
  });
});
