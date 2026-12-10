// The edge's one rate limiting rule (ADR 0016), which stops a flood before it costs a Worker
// request. `node scripts/firewall.mjs` says whether the zone has it; `apply` makes it so. Rules
// this script did not make are never changed.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { siteUrl, WEB_DIRECTORY, workerConfig } from "./cloudflare.mjs";

const API = "https://api.cloudflare.com/client/v4";
const PHASE = "http_ratelimit";

/**
 * Within what the zone's free plan allows (Workers Paid does not change the zone's plan): one
 * rule, matched by path, counted by address and data center over 10 seconds, blocking for 10.
 * Sign out shares the session route's path and the plan cannot match by method, so that route is
 * left to the API's own limits: signing out must always work.
 * Six requests a second is far past a whole office signing up, and more than the API admits.
 */
export const RULE = {
  ref: "dexera_auth_flood",
  description: "Dexera: floods of the sign-in and sign-up routes (scripts/firewall.mjs)",
  expression:
    '(starts_with(http.request.uri.path, "/api/auth/") and http.request.uri.path ne "/api/auth/session")',
  action: "block",
  enabled: true,
  ratelimit: {
    characteristics: ["cf.colo.id", "ip.src"],
    period: 10,
    requests_per_period: 60,
    mitigation_timeout: 10,
  },
};

/** Whether `live` has everything `wanted` does, whatever else the API added to it. */
function matches(live, wanted) {
  if (Array.isArray(wanted)) {
    return (
      Array.isArray(live) &&
      live.length === wanted.length &&
      wanted.every((item) => live.includes(item))
    );
  }
  if (typeof wanted !== "object") return live === wanted;
  return Object.entries(wanted).every(([key, value]) => matches(live?.[key], value));
}

/** The request that gives the zone the rule, or null when it has it. `ruleset` is the phase's, or
 *  null when the zone has none. */
export function plan(zone, ruleset) {
  const rules = ruleset?.rules ?? [];
  const own = rules.find((rule) => rule.ref === RULE.ref);
  if (own && matches(own, RULE)) return null;
  if (own) {
    return {
      method: "PATCH",
      path: `/zones/${zone}/rulesets/${ruleset.id}/rules/${own.id}`,
      body: RULE,
    };
  }
  if (rules.length > 0) {
    throw new Error("The zone has another rate limiting rule, and its free plan allows one.");
  }
  return ruleset
    ? { method: "POST", path: `/zones/${zone}/rulesets/${ruleset.id}/rules`, body: RULE }
    : {
        method: "PUT",
        path: `/zones/${zone}/rulesets/phases/${PHASE}/entrypoint`,
        body: { rules: [RULE] },
      };
}

async function call(token, path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const answer = await response.json().catch(() => null);
  if (response.status === 404 && method === "GET") return null;
  if (!response.ok || !answer?.success) {
    const why = answer?.errors?.map((error) => error.message).join("; ") || response.status;
    throw new Error(`Cloudflare refused ${method} ${path.split("/").at(-1)}: ${why}`);
  }
  return answer.result;
}

async function main([mode = "check"]) {
  if (!["check", "apply"].includes(mode)) throw new Error("Usage: firewall.mjs [check|apply]");
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error("Set CLOUDFLARE_API_TOKEN; see docs/engineering/deployment.md.");
  const name = new URL(siteUrl(workerConfig(WEB_DIRECTORY))).hostname;
  const zones = await call(token, `/zones?name=${name}`);
  const zone = zones?.[0]?.id;
  if (!zone) throw new Error(`The token does not see the zone ${name}.`);
  const read = () => call(token, `/zones/${zone}/rulesets/phases/${PHASE}/entrypoint`);
  const change = plan(zone, await read());
  if (!change) return console.log(`${name} has the rule.`);
  if (mode === "check") throw new Error(`${name} does not have the rule as committed.`);
  await call(token, change.path, change);
  if (plan(zone, await read())) throw new Error("The rule did not read back as written.");
  console.log(`${name} has the rule now.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
