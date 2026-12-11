// The edge's rules (ADR 0016), which answer a request before it costs a Worker request: one rate
// limiting rule against floods of sign in, and one custom rule against scanners. `node
// scripts/firewall.mjs` says whether the zone has them, `apply` makes it so and `show` prints them.
// Rules this script did not make are never changed.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { siteUrl, WEB_DIRECTORY, workerConfig } from "./cloudflare.mjs";

const API = "https://api.cloudflare.com/client/v4";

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

/**
 * What scanners asked the web Worker for, read from its 404s in production (6,057 in the week to
 * 2026-12-11; these matched 79% of them). No Dexera page, route, asset or ID has any of it:
 * Next's files, the public folder and every path segment the API defines are letters, digits,
 * dashes and a final extension such as `.js`, `.svg` or `.webp`.
 */
export const SCANNER_PATHS = {
  /** Anywhere in the lowercased path: dotfiles and folders (`/.env`, `/.git/`), PHP, WordPress. */
  contains: ["/.", ".php", "/phpinfo", "/wp-", "/cgi-bin/"],
  /** Endings: secrets, backups, dumps, archives, server configs and other stacks' pages. */
  endsWith: [
    ".env",
    ".sql",
    ".bak",
    ".old",
    ".save",
    ".swp",
    ".ini",
    ".log",
    ".yml",
    ".yaml",
    ".key",
    ".pem",
    ".tfstate",
    ".tfvars",
    ".gz",
    ".tar",
    ".zip",
    ".rar",
    ".7z",
    ".asp",
    ".aspx",
    ".jsp",
    ".cgi",
  ],
  /** Left out of the `/.` pattern only: RFC 8615's files, which browsers and crawlers ask for. */
  dotExcept: "/.well-known/",
};

const PATH = "lower(http.request.uri.path)";
const quote = (text) => JSON.stringify(text);

/** Whether the rule blocks `path`, exactly as its expression reads (tests hold real routes to it). */
export function scanner(path) {
  const lowered = path.toLowerCase();
  const { contains, endsWith, dotExcept } = SCANNER_PATHS;
  const [dot, ...others] = contains;
  return (
    (lowered.includes(dot) && !lowered.startsWith(dotExcept)) ||
    others.some((part) => lowered.includes(part)) ||
    endsWith.some((end) => lowered.endsWith(end))
  );
}

function scannerExpression() {
  const { contains, endsWith, dotExcept } = SCANNER_PATHS;
  const [dot, ...others] = contains;
  return [
    `(${PATH} contains ${quote(dot)} and not starts_with(${PATH}, ${quote(dotExcept)}))`,
    ...others.map((part) => `${PATH} contains ${quote(part)}`),
    ...endsWith.map((end) => `ends_with(${PATH}, ${quote(end)})`),
  ].join(" or ");
}

/** A free custom rule (five allowed, no regular expressions): a block, which is not billed.
 *  `contains` is an operator in Cloudflare's rules language, `starts_with` and `ends_with` are
 *  functions: the API refuses `contains(...)`. */
export const SCANNER_RULE = {
  ref: "dexera_scanners",
  description: "Dexera: paths only scanners ask for (scripts/firewall.mjs)",
  expression: scannerExpression(),
  action: "block",
  enabled: true,
};

/** Each rule with its phase. `alone`: the plan allows only that one rule in the phase. */
export const EDGE = [
  { phase: "http_ratelimit", rule: RULE, alone: true },
  { phase: "http_request_firewall_custom", rule: SCANNER_RULE, alone: false },
];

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

/** The request that gives the zone `edge`'s rule, or null when it has it. `ruleset` is the
 *  phase's, or null when the zone has none. */
export function plan(zone, ruleset, { phase, rule, alone } = EDGE[0]) {
  const rules = ruleset?.rules ?? [];
  const own = rules.find((item) => item.ref === rule.ref);
  if (own && matches(own, rule)) return null;
  if (own) {
    return {
      method: "PATCH",
      path: `/zones/${zone}/rulesets/${ruleset.id}/rules/${own.id}`,
      body: rule,
    };
  }
  if (alone && rules.length > 0) {
    throw new Error(`The zone has another ${phase} rule, and its free plan allows one.`);
  }
  return ruleset
    ? {
        method: "POST",
        path: `/zones/${zone}/rulesets/${ruleset.id}/rules`,
        body: rule,
      }
    : {
        method: "PUT",
        path: `/zones/${zone}/rulesets/phases/${phase}/entrypoint`,
        body: { rules: [rule] },
      };
}

async function call(token, path, { method = "GET", body } = {}) {
  const response = await fetch(`${API}${path}`, {
    method,
    signal: AbortSignal.timeout(20_000),
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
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
  if (!["check", "apply", "show"].includes(mode)) {
    throw new Error("Usage: firewall.mjs [check|apply|show]");
  }
  if (mode === "show") return console.log(JSON.stringify(EDGE, null, 2));
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error("Set CLOUDFLARE_API_TOKEN; see docs/engineering/deployment.md.");
  const name = new URL(siteUrl(workerConfig(WEB_DIRECTORY))).hostname;
  const zones = await call(token, `/zones?name=${name}`);
  const zone = zones?.[0]?.id;
  if (!zone) throw new Error(`The token does not see the zone ${name}.`);
  let missing = 0;
  for (const edge of EDGE) {
    const read = () => call(token, `/zones/${zone}/rulesets/phases/${edge.phase}/entrypoint`);
    const change = plan(zone, await read(), edge);
    if (!change) {
      console.log(`${name} has ${edge.rule.ref}.`);
      continue;
    }
    if (mode === "check") {
      console.error(`${name} does not have ${edge.rule.ref} as committed.`);
      missing += 1;
      continue;
    }
    await call(token, change.path, change);
    if (plan(zone, await read(), edge)) {
      throw new Error(`${edge.rule.ref} did not read back as written.`);
    }
    console.log(`${name} has ${edge.rule.ref} now.`);
  }
  if (missing) throw new Error(`${missing} rule(s) differ; run apply with an edit token.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
