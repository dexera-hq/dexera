import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

describe("production build task graph", () => {
  it("generates the API localization required by the web typecheck", async () => {
    const turbo = JSON.parse(await readFile(new URL("../turbo.json", import.meta.url), "utf8"));

    assert.ok(turbo.tasks["@dexera/web#build"].dependsOn.includes("@dexera/api#i18n:compile"));
  });
});
