import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  apiDeployConfig,
  missingEnvironment,
  readJsonc,
  secretProblems,
} from "../../scripts/deploy.mjs";

const id = "0f4a6a2c-6d7b-4f63-9a51-0c8f2b8d2e10";

test("committed Worker configs parse and keep the API private", () => {
  const api = readJsonc(readFileSync("apps/api/wrangler.jsonc", "utf8"));
  const web = readJsonc(readFileSync("apps/web/wrangler.jsonc", "utf8"));
  assert.equal(api.workers_dev, false);
  assert.equal(api.routes, undefined, "The API has no public route");
  assert.equal(api.vars.EMAIL_DELIVERY, "resend");
  assert.match(api.vars.EMAIL_FROM, /@send\.usedexera\.com>$/);
  assert.equal(api.d1_databases[0].database_id, undefined, "Account ids are resolved at deploy");
  assert.deepEqual(
    web.services.find((service) => service.binding === "API"),
    { binding: "API", service: api.name },
  );
});

test("the deploy config injects only the resolved D1 id", () => {
  const config = readJsonc(
    '{\n  // comment\n  "$schema": "x",\n  "name": "api",\n  "d1_databases": [{ "binding": "DB", "database_name": "dexera" }]\n}',
  );
  assert.deepEqual(apiDeployConfig(config, id), {
    name: "api",
    d1_databases: [{ binding: "DB", database_name: "dexera", database_id: id }],
  });
  assert.throws(() => apiDeployConfig(config, "not-an-id"), /Invalid D1/);
  assert.throws(() => apiDeployConfig({ d1_databases: [] }, id), /must bind/);
});

test("deployment refuses missing or malformed secrets before changing anything", () => {
  assert.deepEqual(missingEnvironment({}), [
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "AUTH_SECRET",
    "RESEND_API_KEY",
  ]);
  assert.deepEqual(secretProblems({ AUTH_SECRET: "short", RESEND_API_KEY: "key" }), [
    "AUTH_SECRET must contain at least 32 characters.",
    "RESEND_API_KEY must be a Resend API key (re_...).",
  ]);
  assert.deepEqual(secretProblems({ AUTH_SECRET: "x".repeat(64), RESEND_API_KEY: "re_1" }), []);
});
