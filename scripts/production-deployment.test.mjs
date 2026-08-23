import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";

import { currentPagesDeployment } from "./production-cloudflare.mjs";
import {
  parseBookmarkPayload,
  parsePagesTarget,
  parseWorkerTarget,
  parseWranglerOutput,
  rollbackActions,
  validateProductionConfiguration,
} from "./production-deployment-state.mjs";

const validEnvironment = {
  BETTER_AUTH_SECRET: "b".repeat(32),
  BOOTSTRAP_ADMIN_EMAILS: "admin@example.com",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "c".repeat(20),
  GOOGLE_CLIENT_ID: "123.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "g".repeat(16),
  PRODUCTION_API_URL: "https://api.usedexera.com",
  PRODUCTION_RESEND_FROM: "Dexera <noreply@send.usedexera.com>",
  PRODUCTION_TURNSTILE_SITE_KEY: "t".repeat(20),
  PRODUCTION_WAITLIST_ENABLED: "true",
  PRODUCTION_WEB_ORIGIN: "https://usedexera.com",
  RESEND_API_KEY: "re_12345",
  TURNSTILE_SECRET_KEY: "s".repeat(20),
};

describe("production deployment state", () => {
  it("validates configuration and reports only invalid keys", () => {
    assert.deepEqual(validateProductionConfiguration(validEnvironment), validEnvironment);
    const secret = "private-token-customer@example.com";
    assert.throws(
      () =>
        validateProductionConfiguration({
          ...validEnvironment,
          CLOUDFLARE_API_TOKEN: secret,
          PRODUCTION_WAITLIST_ENABLED: "enabled",
        }),
      (error) => {
        assert.match(error.message, /PRODUCTION_WAITLIST_ENABLED/u);
        assert.doesNotMatch(error.message, new RegExp(secret, "u"));
        return true;
      },
    );
  });

  it("strictly parses bookmarks and rollback targets", async () => {
    const bookmark = "00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683";
    assert.equal(parseBookmarkPayload({ bookmark }), bookmark);
    assert.throws(() => parseBookmarkPayload({ bookmark: "unexpected" }), /malformed/u);
    assert.equal(
      parseWorkerTarget({ versions: [{ version_id: "worker-version-id", percentage: 100 }] }),
      "worker-version-id",
    );
    assert.throws(
      () => parseWorkerTarget({ versions: [{ version_id: "a" }, { version_id: "b" }] }),
      /single-version/u,
    );
    const pagesProject = {
      success: true,
      result: {
        canonical_deployment: {
          id: "pages-deployment-id",
          environment: "production",
          latest_stage: { status: "success" },
        },
      },
    };
    assert.equal(parsePagesTarget(pagesProject), "pages-deployment-id");
    assert.equal(parsePagesTarget({ success: true, result: { canonical_deployment: null } }), null);
    assert.throws(
      () =>
        parsePagesTarget({
          success: true,
          result: { canonical_deployment: { Id: "wrangler-display-id" } },
        }),
      /malformed/u,
    );

    const deploymentId = await currentPagesDeployment("account-id", "api-token", (url, init) => {
      assert.equal(
        url,
        "https://api.cloudflare.com/client/v4/accounts/account-id/pages/projects/dexera-web",
      );
      assert.equal(new Headers(init.headers).get("authorization"), "Bearer api-token");
      return Promise.resolve(Response.json(pagesProject));
    });
    assert.equal(deploymentId, "pages-deployment-id");
  });

  it("parses Wrangler output and restores Pages before Worker", () => {
    assert.equal(
      parseWranglerOutput(
        `${JSON.stringify({ type: "deploy", version: 1, version_id: "new-worker-id" })}\n`,
        "deploy",
      ),
      "new-worker-id",
    );
    assert.equal(
      parseWranglerOutput(
        `${JSON.stringify({ type: "pages-deploy", version: 1, deployment_id: "new-pages-id" })}\n`,
        "pages-deploy",
      ),
      "new-pages-id",
    );
    assert.deepEqual(
      rollbackActions(
        {
          rollbackTargets: {
            workerVersionId: "old-worker-id",
            pagesDeploymentId: "old-pages-id",
          },
        },
        "new-pages-id",
        "release",
      ),
      [
        { type: "pages", target: "old-pages-id" },
        { type: "worker", target: "old-worker-id" },
      ],
    );
  });

  it("keeps authorization, artifact integrity, and migration ordering fail-closed", async () => {
    const [deploymentWorkflow, ciWorkflow] = await Promise.all([
      readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8"),
      readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
    ]);
    const checksum = deploymentWorkflow.indexOf("sha256sum --check --strict SHA256SUMS");
    const configuration = deploymentWorkflow.indexOf("validate-config");
    const provision = deploymentWorkflow.indexOf("pnpm cloudflare:provision");
    const bookmark = deploymentWorkflow.indexOf("capture-bookmark");
    const migration = deploymentWorkflow.indexOf("db:migrate:remote");
    assert.ok(checksum >= 0 && checksum < configuration);
    assert.ok(configuration < provision);
    assert.ok(bookmark > provision && bookmark < migration);
    assert.equal(deploymentWorkflow.includes("pull_request:"), false);
    assert.match(deploymentWorkflow, /retention-days: 7/u);
    assert.equal(ciWorkflow.includes("secrets."), false);
    assert.equal(ciWorkflow.includes("db:migrate:remote"), false);
  });
});
