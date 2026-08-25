import assert from "node:assert/strict";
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
});
