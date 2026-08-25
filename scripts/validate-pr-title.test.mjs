import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

import { validatePullRequestTitle } from "./validate-pr-title.mjs";

describe("pull request title policy", () => {
  it("accepts repository and Dependabot Conventional Commit titles", () => {
    for (const title of [
      "feat(web): add export controls",
      "fix!: remove legacy endpoint",
      "refactor(contracts)!: require validated responses",
      "chore(deps): update production dependencies",
      "chore(deps-dev): update development dependencies",
      "ci(deps): update GitHub Actions",
    ]) {
      assert.doesNotThrow(() => validatePullRequestTitle(title));
    }
  });

  it("rejects missing, unsupported, or malformed titles", () => {
    for (const title of [
      undefined,
      null,
      42,
      "Add export controls",
      "feature(web): add export controls",
      "feat(): add export controls",
      "feat(Web): add export controls",
      "feat(web) add export controls",
      "feat(web): ",
      "feat(web): trailing space ",
      "feat(web): first line\nsecond line",
    ]) {
      assert.throws(() => validatePullRequestTitle(title), /Conventional Commit/u);
    }
  });

  it("uses only Node.js built-ins so the trusted workflow needs no install step", async () => {
    const source = await readFile(new URL("./validate-pr-title.mjs", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from "([^"]+)"/gu)].map((match) => match[1]);

    assert.ok(imports.length > 0);
    assert.equal(
      imports.every((specifier) => specifier.startsWith("node:")),
      true,
    );
  });
});
