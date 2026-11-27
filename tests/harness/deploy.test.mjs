import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  API_DIRECTORY,
  API_SETTINGS,
  apiDatabase,
  apiPictures,
  readJsonc,
  siteUrl,
  WEB_DIRECTORY,
  workerBuildVersion,
  workerConfig,
} from "../../scripts/cloudflare.mjs";
import {
  apiDeployConfig,
  missingEnvironment,
  secretProblems,
} from "../../scripts/deploy.mjs";

const id = "0f4a6a2c-6d7b-4f63-9a51-0c8f2b8d2e10";

test("committed Worker configs parse and keep the API private", () => {
  const api = workerConfig(API_DIRECTORY);
  const web = workerConfig(WEB_DIRECTORY);
  assert.equal(api.workers_dev, false);
  assert.equal(api.routes, undefined, "The API has no public route");
  assert.equal(api.vars.EMAIL_DELIVERY, "resend");
  assert.match(
    api.vars.EMAIL_FROM,
    /@usedexera\.com>$/,
    "Resend verifies usedexera.com, not its send. bounce subdomain",
  );
  assert.equal(
    apiDatabase(api).database_id,
    undefined,
    "Account ids are resolved at deploy",
  );
  assert.deepEqual(
    web.services.find((service) => service.binding === "API"),
    { binding: "API", service: api.name },
  );
  assert.equal(siteUrl(web), "https://usedexera.com");
});

test("the API config sets only variables the API reads, and binds its storage", () => {
  const api = workerConfig(API_DIRECTORY);
  for (const name of Object.keys(api.vars)) {
    assert(
      API_SETTINGS.variables.includes(name),
      `${name} is not an API variable`,
    );
  }
  for (const name of API_SETTINGS.secrets) {
    assert.equal(
      api.vars[name],
      undefined,
      `${name} is a secret, not a variable`,
    );
  }
  assert.equal(apiDatabase(api).binding, API_SETTINGS.database_binding);
  assert.equal(apiPictures(api).binding, API_SETTINGS.pictures_binding);
  assert.equal(apiPictures(api).bucket_name, "dexera-pictures");
});

test("the web Worker declares every binding its code reads", () => {
  const web = workerConfig(WEB_DIRECTORY);
  const declared = readFileSync(`${WEB_DIRECTORY}/cloudflare-env.d.ts`, "utf8");
  const read = [...declared.matchAll(/^\s+(\w+)\??:/gm)].map(
    (match) => match[1],
  );
  const bound = new Set(web.services.map((service) => service.binding));
  assert.deepEqual(read, ["API"]);
  for (const binding of read)
    assert(bound.has(binding), `${binding} is not bound`);
});

test("worker-build follows the locked worker crate", () => {
  assert.match(workerBuildVersion(), /^\d+\.\d+\.\d+$/);
  assert.equal(
    workerBuildVersion('[[package]]\nname = "worker"\nversion = "1.2.3"\n'),
    "1.2.3",
  );
  assert.throws(() => workerBuildVersion(""), /does not lock/);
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
  assert.deepEqual(
    secretProblems({ AUTH_SECRET: "short", RESEND_API_KEY: "key" }),
    [
      "AUTH_SECRET must contain at least 32 bytes.",
      "RESEND_API_KEY must start with re_.",
    ],
  );
  assert.deepEqual(
    secretProblems({ AUTH_SECRET: "x".repeat(64), RESEND_API_KEY: "re_1" }),
    [],
  );
});
