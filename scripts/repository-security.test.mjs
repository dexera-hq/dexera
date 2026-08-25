import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { describe, it } from "node:test";

const workflowsDirectory = new URL("../.github/workflows/", import.meta.url);

async function workflows() {
  const names = (await readdir(workflowsDirectory)).filter((name) => /\.ya?ml$/u.test(name));
  return Promise.all(
    names.map(async (name) => ({
      name,
      contents: await readFile(new URL(name, workflowsDirectory), "utf8"),
    })),
  );
}

describe("repository security policy", () => {
  it("pins every external Action to a full SHA with a release comment", async () => {
    const allowedActions = new Set([
      "actions/cache",
      "actions/checkout",
      "actions/download-artifact",
      "actions/setup-node",
      "actions/upload-artifact",
      "pnpm/action-setup",
    ]);
    const actionReference = /^\s*uses: ([^@\s]+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/u;
    let references = 0;

    for (const workflow of await workflows()) {
      for (const line of workflow.contents
        .split("\n")
        .filter((value) => /^\s*uses:/u.test(value))) {
        if (/^\s*uses: \./u.test(line)) continue;
        const match = actionReference.exec(line);
        assert.ok(match, `${workflow.name} has an unpinned or uncommented Action: ${line.trim()}`);
        assert.ok(
          allowedActions.has(match[1]),
          `${workflow.name} uses unapproved Action ${match[1]}`,
        );
        references += 1;
      }
    }
    assert.ok(references > 0);
  });

  it("keeps CI, title validation, and deployment least-privileged", async () => {
    const [ci, deployment, title] = await Promise.all([
      readFile(new URL("ci.yml", workflowsDirectory), "utf8"),
      readFile(new URL("deploy.yml", workflowsDirectory), "utf8"),
      readFile(new URL("pr-title.yml", workflowsDirectory), "utf8"),
    ]);

    assert.match(ci, /permissions: \{\}/u);
    assert.match(ci, /dependency-audit:\n\s+permissions:\n\s+contents: read/u);
    assert.equal(ci.includes("secrets."), false);
    assert.equal(ci.includes("db:migrate:remote"), false);

    assert.match(title, /pull_request_target:/u);
    assert.match(title, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/u);
    assert.equal(title.includes("github.event.pull_request.head"), false);
    assert.equal(title.includes("secrets."), false);

    assert.match(deployment, /authorize:[\s\S]*?permissions:\n\s+actions: read/u);
    assert.match(deployment, /deploy:[\s\S]*?permissions:\n\s+actions: read\n\s+contents: read/u);
    assert.match(
      deployment,
      /github\.event\.workflow_run\.head_repository\.full_name == github\.repository/u,
    );
  });
});
