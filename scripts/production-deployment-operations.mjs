import { readFile } from "node:fs/promises";

import {
  PAGES_PROJECT,
  rollbackPages,
  rollbackWorker,
  runWrangler,
  WORKER_CONFIG,
  WORKER_NAME,
} from "./production-cloudflare.mjs";
import {
  appendDeploymentSummary,
  assertValidatedSha,
  parseBookmarkPayload,
  parsePagesTarget,
  parseWorkerTarget,
  parseWranglerOutput,
  readDeploymentState,
  rollbackActions,
  writeDeploymentState,
} from "./production-deployment-state.mjs";

function currentPagesDeployment() {
  return parsePagesTarget(
    runWrangler([
      "pages",
      "deployment",
      "list",
      "--project-name",
      PAGES_PROJECT,
      "--environment",
      "production",
      "--json",
    ]),
  );
}

export async function captureTargets(environment) {
  const validatedSha = assertValidatedSha(environment.VALIDATED_SHA ?? "");
  const workerStatus = runWrangler(
    ["deployments", "status", "--name", WORKER_NAME, "--config", WORKER_CONFIG, "--json"],
    { allowNoDeployment: true },
  );
  const state = {
    version: 1,
    validatedSha,
    capturedAt: new Date().toISOString(),
    rollbackTargets: {
      workerVersionId: workerStatus ? parseWorkerTarget(workerStatus) : null,
      pagesDeploymentId: currentPagesDeployment(),
    },
    preMigrationBookmark: null,
    deployments: { workerVersionId: null, pagesDeploymentId: null },
    recovery: { attempted: false, status: "not-required" },
  };
  await writeDeploymentState(environment.DEPLOYMENT_STATE_PATH, state);
}

export async function captureBookmark(environment) {
  const state = await readDeploymentState(environment.DEPLOYMENT_STATE_PATH);
  const payload = runWrangler([
    "d1",
    "time-travel",
    "info",
    "DB",
    "--config",
    WORKER_CONFIG,
    "--json",
  ]);
  state.preMigrationBookmark = parseBookmarkPayload(payload);
  state.bookmarkCapturedAt = new Date().toISOString();
  await writeDeploymentState(environment.DEPLOYMENT_STATE_PATH, state);
  await appendDeploymentSummary([
    "## Production recovery point",
    "",
    `- Validated commit: \`${state.validatedSha}\``,
    `- Pre-migration D1 bookmark: \`${state.preMigrationBookmark}\``,
    `- Captured at: \`${state.bookmarkCapturedAt}\``,
  ]);
}

export async function recordDeployment(kind, outputPath, environment) {
  const state = await readDeploymentState(environment.DEPLOYMENT_STATE_PATH);
  const type = kind === "worker" ? "deploy" : "pages-deploy";
  const identifier = parseWranglerOutput(await readFile(outputPath, "utf8"), type);
  state.deployments[kind === "worker" ? "workerVersionId" : "pagesDeploymentId"] = identifier;
  await writeDeploymentState(environment.DEPLOYMENT_STATE_PATH, state);
}

export async function rollback(scope, environment) {
  const state = await readDeploymentState(environment.DEPLOYMENT_STATE_PATH);
  const currentPagesDeploymentId =
    scope === "release" ? currentPagesDeployment() : state.rollbackTargets.pagesDeploymentId;
  const actions = rollbackActions(state, currentPagesDeploymentId, scope);
  if (actions.length === 0) {
    state.recovery = { attempted: true, status: "rollback-failed" };
    await writeDeploymentState(environment.DEPLOYMENT_STATE_PATH, state);
    throw new Error("No prior application deployment is available for rollback");
  }
  state.recovery = { attempted: true, status: "in-progress" };
  await writeDeploymentState(environment.DEPLOYMENT_STATE_PATH, state);
  try {
    for (const action of actions) {
      if (action.type === "pages") {
        await rollbackPages(
          environment.CLOUDFLARE_ACCOUNT_ID,
          environment.CLOUDFLARE_API_TOKEN,
          action.target,
        );
      } else {
        rollbackWorker(action.target, state.validatedSha);
      }
    }
    if (!state.rollbackTargets.workerVersionId) {
      throw new Error("No prior Worker version is available for rollback");
    }
    if (
      scope === "release" &&
      currentPagesDeploymentId !== state.rollbackTargets.pagesDeploymentId &&
      !state.rollbackTargets.pagesDeploymentId
    ) {
      throw new Error("No prior Pages deployment is available for rollback");
    }
    state.recovery.status = "rolled-back";
  } catch (error) {
    state.recovery.status = "rollback-failed";
    await writeDeploymentState(environment.DEPLOYMENT_STATE_PATH, state);
    throw error;
  }
  await writeDeploymentState(environment.DEPLOYMENT_STATE_PATH, state);
}

export async function summarize(environment) {
  const state = await readDeploymentState(environment.DEPLOYMENT_STATE_PATH);
  const recoveryStatus =
    state.recovery.status === "not-required" &&
    state.deployments.workerVersionId &&
    state.deployments.pagesDeploymentId
      ? "healthy"
      : state.recovery.status;
  await appendDeploymentSummary([
    "",
    "## Deployment result",
    "",
    `- Recovery status: **${recoveryStatus}**`,
    `- Previous Worker version: \`${state.rollbackTargets.workerVersionId ?? "none"}\``,
    `- Previous Pages deployment: \`${state.rollbackTargets.pagesDeploymentId ?? "none"}\``,
    `- New Worker version: \`${state.deployments.workerVersionId ?? "none"}\``,
    `- New Pages deployment: \`${state.deployments.pagesDeploymentId ?? "none"}\``,
    "- D1 restore: **not attempted**",
  ]);
}
