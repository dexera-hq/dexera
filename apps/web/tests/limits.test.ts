import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { API_RATE_LIMITS } from "@dexera/api-client";
import { reconnectDelay } from "../src/lib/sleep";
import { SlidingLimit } from "../src/lib/sliding-limit";
import { waitText } from "../src/lib/time";
import {
  failureMessage,
  isRateLimited,
  isRefused,
  patiently,
  RequestFailed,
  requestFailure,
  retryAfter,
  webEmpty,
  webJson,
} from "../src/lib/web-client";

const API = join(import.meta.dirname, "../src/app/api");
const limited = (seconds?: number) =>
  requestFailure(
    {
      code: "rate_limited",
      message: "Slow down.",
      ...(seconds ? { retry_after_seconds: seconds } : {}),
    },
    429,
  );

/**
 * Limits live in the Rust API, so a web route is limited by calling it, once, with the visitor's
 * address. These answer without it; add one only with its reason.
 */
const OWN_ANSWER: Record<string, string> = {};
/** Routes that answer in their own shape instead of `apiRoute`'s errors. */
const OWN_SHAPE: Record<string, string> = {
  "health/route.ts": "Answers the status page in HealthResponse's shape",
};

/** Shared server helpers that reach the API through the shared transport (and, for route
 *  builders, wrap `apiRoute`), so the routes that call them are checked through their source. */
const BUILDERS: Record<string, string> = {
  intelligenceRoute: "../../lib/server/intelligence-route.ts",
  lookUpSession: "../../lib/server/account.ts",
};

const files = readdirSync(API, { recursive: true, encoding: "utf8" });

/** A route's source with that of the builders it is made with. */
function routeSource(route: string) {
  const source = readFileSync(join(API, route), "utf8");
  return [
    source,
    ...Object.entries(BUILDERS)
      .filter(([builder]) => source.includes(`${builder}(`))
      .map(([, path]) => readFileSync(join(API, path), "utf8")),
  ].join("\n");
}

test("every web route reaches the API, and so its limits, through the shared transport", () => {
  const routes = files.filter((file) => /route\.tsx?$/.test(file));
  assert.ok(routes.length > 30);
  for (const route of routes) {
    const source = routeSource(route);
    if (!(route in OWN_ANSWER)) assert.match(source, /await apiTransport\(\)/, route);
    if (!(route in OWN_SHAPE)) assert.match(source, /apiRoute/, route);
    assert.doesNotMatch(source, /forwarded-for|x-real-ip|DEXERA_API_ORIGIN/i, route);
  }
});

test("the visitor's address comes from Cloudflare's header alone", () => {
  const source = readFileSync(join(API, "../../lib/server/api.ts"), "utf8");
  assert.match(source, /"cf-connecting-ip"/);
  assert.doesNotMatch(source, /x-forwarded-for|x-real-ip/i);
});

test("a limit's refusal is not final, unlike other refusals", () => {
  assert.equal(isRefused(limited(3)), false);
  assert.equal(isRateLimited(limited(3)), true);
  assert.equal(isRefused(new RequestFailed("No.", 404)), true);
  assert.equal(retryAfter(limited(3)), 3_000);
  assert.equal(retryAfter(limited()), 1_000);
  assert.equal(retryAfter(new RequestFailed("No.", 503)), 0);
});

test("streams never reconnect before a limit's wait, and not all at once", () => {
  for (let index = 0; index < 50; index += 1) {
    const wait = reconnectDelay(1, 60_000);
    assert.ok(wait >= 60_000 && wait <= 75_000, String(wait));
  }
  assert.ok(reconnectDelay(0) <= 300);
});

test("a short limit is waited out, except by a post; a long one is not", async (context) => {
  context.mock.method(Math, "random", () => 0);
  const answers: Response[] = [];
  let sent = 0;
  context.mock.method(globalThis, "fetch", async () => {
    sent += 1;
    return answers.shift() ?? Response.json({ error: { code: "unavailable", message: "Down" } });
  });
  const refusal = (seconds: number) =>
    Response.json(
      { error: { code: "rate_limited", message: "Wait.", retry_after_seconds: seconds } },
      { status: 429 },
    );
  const any = (value: unknown): value is unknown => value !== null;

  answers.push(refusal(1), Response.json({ ok: true }));
  assert.deepEqual(await webJson("/read", any), { ok: true });
  assert.equal(sent, 2);

  sent = 0;
  answers.push(refusal(60));
  await assert.rejects(webJson("/read", any), isRateLimited);
  assert.equal(sent, 1);

  sent = 0;
  answers.push(refusal(1), new Response(null, { status: 204 }));
  await webEmpty("/write", { method: "PUT" });
  assert.equal(sent, 2);

  sent = 0;
  answers.push(refusal(1));
  await assert.rejects(webEmpty("/typing", { method: "PUT", patient: false }), isRateLimited);
  assert.equal(sent, 1);

  sent = 0;
  answers.push(refusal(1));
  await assert.rejects(webEmpty("/write", { method: "POST" }), isRateLimited);
  assert.equal(sent, 1);
});

test("a message says when its limit ends", () => {
  assert.equal(failureMessage(limited(8)), "Slow down. Try again in 8 seconds.");
  assert.equal(waitText(1), "1 second");
  assert.equal(waitText(60_000), "60 seconds");
  assert.equal(waitText(61_000), "2 minutes");
  assert.equal(waitText(3 * 3_600_000), "3 hours");
});

test("the page counts messages as the API does, and forgets ones that came to nothing", () => {
  const limit = new SlidingLimit({ max: 2, seconds: 60 });
  limit.take(0);
  const second = limit.take(10_000);
  assert.equal(limit.fullUntil(10_000), 60_500);
  assert.equal(limit.fullUntil(60_500), null);
  limit.release(second);
  assert.equal(limit.fullUntil(10_000), null);
  // A clock set back never makes anyone wait for the future.
  limit.take(20_000);
  limit.take(20_000);
  assert.equal(limit.fullUntil(1_000), null);
});

test("a refusal at the edge is a limit like any other", async (context) => {
  // How long the edge's own rule, which the page cannot read, blocks for.
  const firewall: { RULE: { ratelimit: { mitigation_timeout: number } } } = await import(
    new URL("../../../scripts/firewall.mjs", import.meta.url).href
  );
  let headers: Record<string, string> = {};
  context.mock.method(globalThis, "fetch", async () => {
    return new Response("<h1>error 1015</h1>", { status: 429, headers });
  });
  const refused = () => webEmpty("/api/auth/code", { method: "POST" }).catch((error) => error);
  assert.equal(retryAfter(await refused()), firewall.RULE.ratelimit.mitigation_timeout * 1_000);
  headers = { "retry-after": "7" };
  assert.ok(isRateLimited(await refused()));
  assert.equal(retryAfter(await refused()), 7_000);
});

test("waiting stops when the page leaves", async () => {
  const controller = new AbortController();
  const waiting = patiently(() => Promise.reject(limited(5)), controller.signal);
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(waiting, { name: "AbortError" });
});

test("the limits clients read come from the contract", () => {
  assert.deepEqual(API_RATE_LIMITS.post_message.quotas, [{ max: 30, seconds: 60 }]);
  assert.ok(API_RATE_LIMITS.post_message.message);
});
