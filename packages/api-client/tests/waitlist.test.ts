import assert from "node:assert/strict";
import test from "node:test";
import { type ApiTransport, isWaitlistRequest, joinWaitlist } from "../src/index";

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

test("joining the waitlist forwards the client hint and returns nothing", async () => {
  const seen: Request[] = [];
  const joined = await joinWaitlist(transport(204, undefined, seen), { email: "a@example.com" });
  assert.deepEqual(joined, { ok: true, status: 204, data: undefined });
  const request = seen[0];
  assert.ok(request);
  assert.equal(request.method, "POST");
  assert.equal(request.url, "https://api.internal/v1/waitlist");
  assert.equal(request.headers.get("x-dexera-client"), "203.0.113.4");
  assert.deepEqual(await request.json(), { email: "a@example.com" });
});

test("a refused sign-up is returned, not thrown", async () => {
  const limited = {
    error: { code: "rate_limited", message: "Wait.", retry_after_seconds: 12 },
  };
  assert.deepEqual(await joinWaitlist(transport(429, limited), { email: "a@example.com" }), {
    ok: false,
    status: 429,
    error: limited.error,
  });
});

test("the request guard accepts an address and nothing else", () => {
  assert.equal(isWaitlistRequest({ email: "a@example.com" }), true);
  assert.equal(isWaitlistRequest({ email: "a@example.com", extra: true }), false);
  assert.equal(isWaitlistRequest({}), false);
});
