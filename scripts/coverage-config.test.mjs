import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";

const root = path.resolve(import.meta.dirname, "..");

async function source(relativePath) {
  return readFile(path.join(root, relativePath), "utf8");
}

describe("coverage gate configuration", () => {
  it("uses the runtime-compatible providers and explicit source boundaries", async () => {
    const [api, web, contracts, localization] = await Promise.all([
      source("apps/api/vitest.config.ts"),
      source("apps/web/vite.config.ts"),
      source("packages/contracts/vitest.config.ts"),
      source("packages/localization/vitest.config.ts"),
    ]);

    assert.match(api, /provider: "istanbul"/u);
    assert.match(api, /\.\.\/\.\.\/packages\/db\/src\/\*\*\/\*\.ts/u);
    assert.match(api, /src\/paraglide\/\*\*/u);
    for (const configuration of [web, contracts, localization]) {
      assert.match(configuration, /provider: "v8"/u);
      assert.match(configuration, /json-summary/u);
      assert.match(configuration, /thresholds:/u);
    }
    assert.match(web, /src\/\*\*\/\*\.test/u);
    assert.match(web, /src\/paraglide\/\*\*/u);
  });

  it("assigns each cached coverage task its own report directory", async () => {
    const turbo = JSON.parse(await source("turbo.json"));

    for (const suite of ["api", "contracts", "localization", "web"]) {
      assert.deepEqual(turbo.tasks[`@dexera/${suite}#coverage`].outputs, [
        `../../coverage/${suite}/**`,
      ]);
    }
  });

  it("keeps critical security, validation, and contract floors meaningful", async () => {
    const [api, web, contracts] = await Promise.all([
      source("apps/api/vitest.config.ts"),
      source("apps/web/vite.config.ts"),
      source("packages/contracts/vitest.config.ts"),
    ]);

    assert.match(api, /src\/\{access,http,turnstile\}\.ts/u);
    assert.match(web, /src\/lib\/\{access-queries,api,contract-validation\}\.ts/u);
    assert.match(contracts, /"src\/\*\*\/\*\.ts"/u);
    for (const configuration of [api, web]) {
      assert.match(configuration, /branches: 85/u);
      assert.match(configuration, /statements: 90/u);
    }
    assert.match(contracts, /branches: 93\.33/u);
  });
});
