import { spawnSync } from "node:child_process";

import { isRecord, parsePagesTarget } from "./production-deployment-state.mjs";

export const WORKER_CONFIG = "apps/api/wrangler.jsonc";
export const WORKER_NAME = "dexera-api";
export const PAGES_PROJECT = "dexera-web";

function pagesProjectUrl(accountId) {
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/${PAGES_PROJECT}`;
}

export function runWrangler(arguments_, { allowNoDeployment = false, inheritOutput = false } = {}) {
  const result = spawnSync("pnpm", ["exec", "wrangler", ...arguments_], {
    cwd: process.cwd(),
    encoding: "utf8",
    env: process.env,
    ...(inheritOutput ? { stdio: "inherit" } : {}),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const output = `${result.stderr ?? ""}\n${result.stdout ?? ""}`;
    if (allowNoDeployment && /has no deployments|does not exist|not found/iu.test(output)) {
      return null;
    }
    throw new Error("Cloudflare deployment command failed");
  }
  if (inheritOutput) return undefined;
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new Error("Cloudflare deployment command returned malformed JSON");
  }
}

export async function currentPagesDeployment(accountId, token, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(pagesProjectUrl(accountId), {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error("Pages project lookup failed");
  return parsePagesTarget(await response.json());
}

export async function rollbackPages(accountId, token, deploymentId, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(
    `${pagesProjectUrl(accountId)}/deployments/${deploymentId}/rollback`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
    },
  );
  if (!response.ok) throw new Error("Pages rollback failed");
  const payload = await response.json();
  if (!isRecord(payload) || payload.success !== true) {
    throw new Error("Pages rollback response was malformed");
  }
}

export function rollbackWorker(versionId, validatedSha) {
  runWrangler(
    [
      "rollback",
      versionId,
      "--name",
      WORKER_NAME,
      "--config",
      WORKER_CONFIG,
      "--message",
      `Automatic rollback for ${validatedSha}`,
      "--yes",
    ],
    { inheritOutput: true },
  );
}
