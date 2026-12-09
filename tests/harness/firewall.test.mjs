import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { WEB_DIRECTORY } from "../../scripts/cloudflare.mjs";
import { plan, RULE } from "../../scripts/firewall.mjs";

const zone = "z";
const live = { ...RULE, id: "r", version: "3", ratelimit: { ...RULE.ratelimit, extra: true } };

test("a zone with the rule is left alone, whatever Cloudflare adds to it", () => {
  assert.equal(plan(zone, { id: "s", rules: [live] }), null);
});

test("a missing or changed rule is put back, and only that rule", () => {
  assert.equal(plan(zone, null).method, "PUT");
  assert.deepEqual(plan(zone, { id: "s", rules: [] }).path, "/zones/z/rulesets/s/rules");
  const changed = [{ ...live, enabled: false }, { ref: "other" }];
  const change = plan(zone, { id: "s", rules: changed });
  assert.equal(change.method, "PATCH");
  assert.equal(change.path, "/zones/z/rulesets/s/rules/r");
  const period = { ...live, ratelimit: { ...RULE.ratelimit, requests_per_period: 5 } };
  assert.equal(plan(zone, { id: "s", rules: [period] }).method, "PATCH");
});

test("another rule is never replaced", () => {
  assert.throws(() => plan(zone, { id: "s", rules: [{ ref: "theirs" }] }), /another/);
});

test("the rule covers the routes that exist, but never the one that signs out", () => {
  const routes = resolve(WEB_DIRECTORY, "src/app/api/auth");
  assert.ok(readdirSync(routes).length > 1);
  assert.ok(existsSync(resolve(routes, "session/route.ts")));
  assert.match(RULE.expression, /starts_with\(http\.request\.uri\.path, "\/api\/auth\/"\)/);
  assert.match(RULE.expression, /path ne "\/api\/auth\/session"/);
  // The zone's free plan's only values.
  assert.equal(RULE.ratelimit.period, 10);
  assert.equal(RULE.ratelimit.mitigation_timeout, 10);
});
