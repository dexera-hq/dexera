import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { WEB_DIRECTORY } from "../../scripts/cloudflare.mjs";
import { EDGE, plan, RULE, SCANNER_RULE, scanner } from "../../scripts/firewall.mjs";

const zone = "z";
const live = {
  ...RULE,
  id: "r",
  version: "3",
  ratelimit: { ...RULE.ratelimit, extra: true },
};
const [limit, scanners] = EDGE;

test("a zone with the rule is left alone, whatever Cloudflare adds to it", () => {
  assert.equal(plan(zone, { id: "s", rules: [live] }), null);
  const own = { ...SCANNER_RULE, id: "c", last_updated: "now" };
  assert.equal(plan(zone, { id: "s", rules: [{ ref: "theirs" }, own] }, scanners), null);
});

test("a missing or changed rule is put back, and only that rule", () => {
  assert.equal(plan(zone, null).method, "PUT");
  assert.deepEqual(plan(zone, { id: "s", rules: [] }).path, "/zones/z/rulesets/s/rules");
  const changed = [{ ...live, enabled: false }, { ref: "other" }];
  const change = plan(zone, { id: "s", rules: changed });
  assert.equal(change.method, "PATCH");
  assert.equal(change.path, "/zones/z/rulesets/s/rules/r");
  const period = {
    ...live,
    ratelimit: { ...RULE.ratelimit, requests_per_period: 5 },
  };
  assert.equal(plan(zone, { id: "s", rules: [period] }).method, "PATCH");
  const put = plan(zone, null, scanners);
  assert.equal(put.path, "/zones/z/rulesets/phases/http_request_firewall_custom/entrypoint");
  const edited = { ...SCANNER_RULE, id: "c", expression: "true" };
  assert.equal(plan(zone, { id: "s", rules: [edited] }, scanners).method, "PATCH");
});

test("another rule is never replaced", () => {
  assert.throws(() => plan(zone, { id: "s", rules: [{ ref: "theirs" }] }, limit), /another/);
  // Custom rules share their phase: ours is added beside theirs.
  const added = plan(zone, { id: "s", rules: [{ ref: "theirs" }] }, scanners);
  assert.equal(added.method, "POST");
  assert.equal(added.body, SCANNER_RULE);
});

test("the rule covers the routes that exist, but never the one that signs out", () => {
  const routes = resolve(WEB_DIRECTORY, "src/app/api/auth");
  assert.ok(readdirSync(routes).length > 1);
  assert.ok(existsSync(resolve(routes, "session/route.ts")));
  assert.match(RULE.expression, /starts_with\(http\.request\.uri\.path, "\/api\/auth\/"\)/);
  assert.match(RULE.expression, /path ne "\/api\/auth\/session"/);
  // The zone's free plan's only values.
  assert.equal(RULE.ratelimit.period, 10);
  assert.equal(RULE.ratelimit.mitigation_timeout, 10);
});

/** Every file under `directory`, as paths relative to it with forward slashes. */
function files(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)).split(sep).join("/"));
}

/** Each page and route handler's URL, its dynamic segments filled with IDs of the API's shapes. */
function webRoutes() {
  const sample = {
    article: "0123456789abcdef0123456789abcdef",
    instrument: "BTC-USDC",
    message: "1234567890",
    reaction: "%F0%9F%91%8D",
  };
  const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
  return files(resolve(WEB_DIRECTORY, "src/app"))
    .filter((file) => /(^|\/)(page|route)\.tsx?$/.test(file))
    .map((file) => {
      const segments = file.split("/").slice(0, -1);
      const filled = segments
        .filter((segment) => !/^\(.*\)$/.test(segment))
        .map((segment) => segment.replace(/^\[(\w+)\]$/, (_, name) => sample[name] ?? uuid));
      return `/${filled.join("/")}`;
    });
}

test("the scanner rule never blocks a Dexera page, route or asset", () => {
  const routes = webRoutes();
  assert.ok(routes.includes("/dashboard/portfolio"));
  assert.ok(routes.includes("/api/auth/session"));
  const assets = files(resolve(WEB_DIRECTORY, "public")).map((file) => `/${file}`);
  assert.ok(assets.length > 10);
  const others = [
    "/",
    "/sign-in",
    "/favicon.ico",
    "/robots.txt",
    "/sitemap.xml",
    "/.well-known/security.txt",
    "/.well-known/acme-challenge/Xy_z-123",
    "/_next/static/chunks/0tbb0-n_lj069.js",
    "/_next/static/chunks/main.js.map",
    "/_next/static/css/1a2b3c.css",
    "/_next/static/media/inter-latin.4f5e6d.woff2",
    "/_next/static/AbC_123-x/_buildManifest.js",
    "/_next/data/AbC/dashboard.json",
  ];
  const blocked = [...routes, ...assets, ...others].filter(scanner);
  assert.deepEqual(blocked, []);
});

test("the scanner rule blocks what scanners asked production for", () => {
  for (const path of [
    "/.env",
    "/api/.env.production",
    "/.git/config",
    "/.well-known/../.env",
    "/.vscode/sftp.json",
    "/xmlrpc.php",
    "/WP-LOGIN.PHP",
    "/wp-admin/install",
    "/_profiler/phpinfo",
    "/cgi-bin/luci",
    "/api/config/parameters.yml",
    "/backup.sql",
    "/terraform.tfstate",
    "/server.key",
    "/site.tar.gz",
    "/admin/login.aspx",
  ]) {
    assert.ok(scanner(path), path);
  }
});

test("the scanner rule's expression says what scanner() does, within the free plan", () => {
  const expression = SCANNER_RULE.expression;
  assert.ok(expression.length <= 4096, `${expression.length} characters`);
  assert.doesNotMatch(expression, /matches|~/, "regular expressions need a Business plan");
  assert.match(
    expression,
    /^\(lower\(http\.request\.uri\.path\) contains "\/\." and not starts_with\(lower\(http\.request\.uri\.path\), "\/\.well-known\/"\)\) or /,
  );
  assert.doesNotMatch(expression, /contains\(/, "contains is an operator, not a function");
  assert.match(expression, /ends_with\(lower\(http\.request\.uri\.path\), "\.env"\)/);
  assert.equal(SCANNER_RULE.action, "block");
});
