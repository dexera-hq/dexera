import { appendFile, readFile, writeFile } from "node:fs/promises";

import { configurationIssueKeys, productionDeploymentConfigurationSchema } from "@dexera/contracts";
import { z } from "zod";

const BOOKMARK_PATTERN = /^[0-9a-f]{8,}(?:-[0-9a-f]{8,})+$/u;
const SHA_PATTERN = /^[0-9a-f]{40}$/u;
const recordSchema = z.record(z.string(), z.unknown());
const stringSchema = z.string();

const productionKeys = [
  "BETTER_AUTH_SECRET",
  "BOOTSTRAP_ADMIN_EMAILS",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "PRODUCTION_API_URL",
  "PRODUCTION_RESEND_FROM",
  "PRODUCTION_TURNSTILE_SITE_KEY",
  "PRODUCTION_WAITLIST_ENABLED",
  "PRODUCTION_WEB_ORIGIN",
  "RESEND_API_KEY",
  "TURNSTILE_SECRET_KEY",
];

export function productionConfigurationFrom(environment) {
  return Object.fromEntries(productionKeys.map((key) => [key, environment[key]]));
}

export function validateProductionConfiguration(environment) {
  const result = productionDeploymentConfigurationSchema.safeParse(
    productionConfigurationFrom(environment),
  );
  if (!result.success) {
    throw new Error(
      `Invalid production configuration: ${configurationIssueKeys(result.error).join(", ")}`,
    );
  }
  return result.data;
}

export function isRecord(value) {
  return recordSchema.safeParse(value).success;
}

export function parseBookmarkPayload(payload) {
  if (
    !isRecord(payload) ||
    !stringSchema.safeParse(payload.bookmark).success ||
    !BOOKMARK_PATTERN.test(payload.bookmark)
  ) {
    throw new Error("Cloudflare returned a malformed D1 bookmark response");
  }
  return payload.bookmark;
}

export function parseWorkerTarget(payload) {
  if (!isRecord(payload) || !Array.isArray(payload.versions)) {
    throw new Error("Cloudflare returned a malformed Worker deployment response");
  }
  if (payload.versions.length === 0) return null;
  if (payload.versions.length !== 1) {
    throw new Error("The current Worker deployment is not a single-version deployment");
  }
  const [version] = payload.versions;
  if (
    !isRecord(version) ||
    !stringSchema.safeParse(version.version_id).success ||
    version.version_id.length < 8 ||
    version.percentage !== 100
  ) {
    throw new Error("Cloudflare returned an unsupported Worker deployment response");
  }
  return version.version_id;
}

function isSuccessfulProductionDeployment(value) {
  return (
    isRecord(value) &&
    stringSchema.safeParse(value.id).success &&
    value.id.length >= 8 &&
    value.environment === "production" &&
    isRecord(value.latest_stage) &&
    value.latest_stage.status === "success"
  );
}

export function parsePagesTarget(payload) {
  if (!isRecord(payload) || payload.success !== true || !isRecord(payload.result)) {
    throw new Error("Cloudflare returned a malformed Pages deployments response");
  }
  const deployment = payload.result.canonical_deployment;
  if (deployment === null) return null;
  if (!isSuccessfulProductionDeployment(deployment)) {
    throw new Error("Cloudflare returned a malformed Pages deployments response");
  }
  return deployment.id;
}

export function parseWranglerOutput(contents, expectedType) {
  const entries = contents
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((entry) => isRecord(entry) && entry.type === expectedType && entry.version === 1);
  const entry = entries.at(-1);
  const identifier = expectedType === "deploy" ? entry?.version_id : entry?.deployment_id;
  if (!stringSchema.safeParse(identifier).success || identifier.length < 8) {
    throw new Error(`Wrangler did not record a valid ${expectedType} identifier`);
  }
  return identifier;
}

export function rollbackActions(state, currentPagesDeploymentId, scope) {
  if (!isRecord(state) || !isRecord(state.rollbackTargets)) {
    throw new Error("Deployment recovery state is malformed");
  }
  const actions = [];
  if (
    scope === "release" &&
    state.rollbackTargets.pagesDeploymentId &&
    currentPagesDeploymentId !== state.rollbackTargets.pagesDeploymentId
  ) {
    actions.push({ type: "pages", target: state.rollbackTargets.pagesDeploymentId });
  }
  if (state.rollbackTargets.workerVersionId) {
    actions.push({ type: "worker", target: state.rollbackTargets.workerVersionId });
  }
  return actions;
}

export async function readDeploymentState(path) {
  const state = JSON.parse(await readFile(path, "utf8"));
  if (!isRecord(state) || state.version !== 1 || !SHA_PATTERN.test(state.validatedSha ?? "")) {
    throw new Error("Deployment recovery state is malformed");
  }
  return state;
}

export async function writeDeploymentState(path, state) {
  await writeFile(path, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

export async function appendDeploymentSummary(lines, environment = process.env) {
  if (!environment.GITHUB_STEP_SUMMARY) return;
  await appendFile(environment.GITHUB_STEP_SUMMARY, `${lines.join("\n")}\n`);
}

export function assertValidatedSha(value) {
  if (!SHA_PATTERN.test(value)) throw new Error("Validated SHA is malformed");
  return value;
}
