import assert from "node:assert/strict";
import test from "node:test";
import {
  type ApiTransport,
  ApiUnavailableError,
  createPasswordSession,
  createSession,
  deleteSession,
  getSession,
  isEmailCodeRequest,
  isPasswordSessionRequest,
  isRegistrationRequest,
  isSessionRequest,
  isSessionToken,
  register,
  requestEmailCode,
} from "../src/index";

function transport(status: number, body: unknown, seen: Request[] = []): ApiTransport {
  return {
    baseUrl: "https://api.internal",
    client: "203.0.113.4",
    fetch: async (request) => {
      seen.push(request);
      return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    },
  };
}

const error = (code: string) => ({ error: { code, message: "Safe message." } });

test("code requests forward the client hint and validate the accepted response", async () => {
  const seen: Request[] = [];
  const accepted = { expires_in_seconds: 600, resend_after_seconds: 30 };
  const result = await requestEmailCode(transport(202, accepted, seen), {
    email: "a@example.com",
  });
  assert.deepEqual(result, { ok: true, status: 202, data: accepted });
  const request = seen[0];
  assert.ok(request);
  assert.equal(request.method, "POST");
  assert.equal(request.url, "https://api.internal/v1/auth/email-codes");
  assert.equal(request.headers.get("x-dexera-client"), "203.0.113.4");
  assert.deepEqual(await request.json(), { email: "a@example.com" });
});

test("documented API errors are returned, not thrown", async () => {
  const limited = {
    error: { code: "rate_limited", message: "Wait.", retry_after_seconds: 12 },
  };
  assert.deepEqual(await requestEmailCode(transport(429, limited), { email: "a@example.com" }), {
    ok: false,
    status: 429,
    error: limited.error,
  });
  const invalid = await createSession(transport(401, error("invalid_code")), {
    email: "a@example.com",
    code: "123456",
  });
  assert.equal(invalid.ok, false);
  assert.equal(!invalid.ok && invalid.error.code, "invalid_code");
});

test("contract violations and transport failures throw ApiUnavailableError", async () => {
  await assert.rejects(
    requestEmailCode(transport(202, { expires_in_seconds: "soon" }), { email: "a@example.com" }),
    ApiUnavailableError,
  );
  await assert.rejects(
    createSession(transport(500, { detail: "stack trace" }), { email: "a@b.co", code: "123456" }),
    /failed \(500\)/,
  );
  await assert.rejects(
    createSession(transport(400, error("not_a_documented_code")), { email: "a@b.co", code: "1" }),
    ApiUnavailableError,
  );
  const unreachable: ApiTransport = {
    baseUrl: "https://api.internal",
    fetch: async () => {
      throw new TypeError("network down");
    },
  };
  await assert.rejects(getSession(unreachable, "a".repeat(43)), /could not be reached/);
});

test("sessions send the bearer token and accept an empty sign-out response", async () => {
  const seen: Request[] = [];
  const session = { account: { role: "member", email: "a@example.com" }, expires_at_ms: 1 };
  const current = await getSession(transport(200, session, seen), "token-value");
  assert.deepEqual(current, { ok: true, status: 200, data: session });
  assert.equal(seen[0]?.headers.get("authorization"), "Bearer token-value");
  const signedOut = await deleteSession(transport(204, undefined, seen), "token-value");
  assert.deepEqual(signedOut, { ok: true, status: 204, data: undefined });
  assert.equal(seen[1]?.method, "DELETE");
});

test("sign up and password sign in return a session", async () => {
  const created = {
    token: "a".repeat(43),
    expires_at_ms: 1,
    account: { role: "member", email: "maya@example.com", username: "Maya_Chen" },
    account_created: true,
  };
  const seen: Request[] = [];
  const signedUp = await register(transport(201, created, seen), {
    email: "maya@example.com",
    code: "123456",
    username: "Maya_Chen",
    password: "correct horse",
  });
  assert.deepEqual(signedUp, { ok: true, status: 201, data: created });
  assert.equal(seen[0]?.url, "https://api.internal/v1/auth/accounts");

  const signedIn = await createPasswordSession(transport(201, created, seen), {
    login: "maya_chen",
    password: "correct horse",
  });
  assert.ok(signedIn.ok);
  // Every request names the visitor's network, for the limits anonymous ones have.
  assert.equal(seen[0]?.headers.get("x-dexera-client"), "203.0.113.4");
  assert.equal(seen[1]?.url, "https://api.internal/v1/auth/password-session");
  assert.equal(seen[1]?.headers.get("x-dexera-client"), "203.0.113.4");
  assert.deepEqual(await seen[1]?.json(), { login: "maya_chen", password: "correct horse" });

  const refused = await createPasswordSession(transport(401, error("invalid_credentials")), {
    login: "maya_chen",
    password: "wrong password",
  });
  assert.equal(!refused.ok && refused.error.code, "invalid_credentials");
  const taken = await register(transport(409, error("username_taken")), {
    email: "leo@example.com",
    code: "123456",
    username: "Maya_Chen",
    password: "correct horse",
  });
  assert.equal(!taken.ok && taken.error.code, "username_taken");
});

test("contract guards come from the Rust schemas", () => {
  assert.equal(isSessionToken("a".repeat(43)), true);
  for (const value of ["a".repeat(42), `${"a".repeat(42)}+`, undefined, 7]) {
    assert.equal(isSessionToken(value), false);
  }
  assert.equal(isSessionRequest({ email: "a@example.com", code: "123456" }), true);
  assert.equal(isSessionRequest({ email: "a@example.com", code: "12345" }), false);
  assert.equal(isSessionRequest({ email: "a@example.com", code: "123456", extra: 1 }), false);
  assert.equal(isEmailCodeRequest({ email: "a".repeat(255) }), false);
  assert.equal(isEmailCodeRequest({ email: "a@example.com", username: "Maya_Chen" }), true);
  assert.equal(isEmailCodeRequest({ email: "a@example.com", username: "no spaces" }), false);
  const signUp = {
    email: "a@example.com",
    code: "123456",
    username: "Maya_Chen",
    password: "correct horse",
  };
  assert.equal(isRegistrationRequest(signUp), true);
  const { password: _password, ...withoutPassword } = signUp;
  assert.equal(isRegistrationRequest(withoutPassword), true);
  assert.equal(isRegistrationRequest({ ...signUp, password: "short" }), false);
  assert.equal(isRegistrationRequest({ ...signUp, username: "ab" }), false);
  assert.equal(isPasswordSessionRequest({ login: "maya_chen", password: "correct horse" }), true);
  assert.equal(isPasswordSessionRequest({ login: "", password: "correct horse" }), false);
});
