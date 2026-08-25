import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";

import {
  clientIp,
  getSession,
  isAdminSession,
  isAllowedOrigin,
  isAuthenticCustomRequest,
  jsonValidationError,
  jsonValidationErrorCode,
  safeLimit,
} from "../src/http";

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

describe("HTTP boundary helpers", () => {
  it("bounds request limits and keeps missing client addresses anonymous", () => {
    expect(safeLimit(undefined)).toBe(25);
    expect(safeLimit("not-a-number")).toBe(25);
    expect(safeLimit("0")).toBe(1);
    expect(safeLimit("500")).toBe(50);
    expect(safeLimit("12")).toBe(12);
    expect(clientIp(request())).toBe("unknown");
    expect(clientIp(request({ "cf-connecting-ip": "192.0.2.1" }))).toBe("192.0.2.1");
  });

  it.each([
    ["PATCH", "/admin/users/member/access", "invalid_access_status"],
    ["POST", "/waitlist", "invalid_email"],
    ["POST", "/admin/invitations", "invalid_email"],
    ["GET", "/waitlist", null],
    ["POST", "/other", null],
  ] as const)("maps %s %s validation failures", (method, path, code) => {
    expect(jsonValidationErrorCode(request({}, method, path))).toBe(code);
  });

  it("normalizes only validation HTTP exceptions", () => {
    const json = vi.fn((body, status) => Response.json(body, { status }));
    const handler = jsonValidationError("invalid_email");
    // SAFETY: The handler only uses Hono's `json` method, which this focused test double provides.
    const context = { json } as never;
    const response = handler(new HTTPException(400), context);

    expect(json).toHaveBeenCalledWith({ error: "invalid_email" }, 400);
    expect(response).toBeInstanceOf(Response);
    expect(() => handler(new TypeError("failure"), context)).toThrow(TypeError);
    expect(() => handler(new HTTPException(401), context)).toThrow(HTTPException);
  });

  it("delegates session loading and recognizes active administrators", async () => {
    const getSessionMock = vi.fn().mockResolvedValue(null);
    const auth = { api: { getSession: getSessionMock } };
    const incoming = request({ authorization: "Bearer test" });

    await expect(getSession(auth, incoming)).resolves.toBeNull();
    expect(getSessionMock).toHaveBeenCalledWith({ headers: incoming.headers });
    expect(isAdminSession(null)).toBe(false);
    expect(isAdminSession({ user: { role: "admin", accessStatus: "active" } })).toBe(false);
    const user = {
      id: "member-1",
      name: "Member",
      email: "member@example.com",
      locale: "en" as const,
    };
    expect(isAdminSession({ user: { ...user, role: "member", accessStatus: "active" } })).toBe(
      false,
    );
    expect(isAdminSession({ user: { ...user, role: "admin", accessStatus: "revoked" } })).toBe(
      false,
    );
    expect(isAdminSession({ user: { ...user, role: "admin", accessStatus: "active" } })).toBe(true);
  });
});
