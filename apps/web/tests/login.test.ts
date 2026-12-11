import assert from "node:assert/strict";
import test from "node:test";
import {
  afterSignIn,
  authPageRedirect,
  expiredHref,
  expiredRedirect,
  landingRedirect,
  loginHref,
  safeNext,
  signInHref,
  signInReason,
} from "../src/lib/login";
import { isWithin, ROUTES } from "../src/lib/routes";

test("return paths stay inside the dashboard on this site", () => {
  assert.equal(safeNext("/dashboard"), "/dashboard");
  assert.equal(
    safeNext("/dashboard/terminal?instrument=ETH-PERP&interval=1h"),
    "/dashboard/terminal?instrument=ETH-PERP&interval=1h",
  );
  for (const unsafe of [
    "https://evil.example/dashboard",
    "//evil.example/dashboard",
    "/\\evil.example",
    "/dashboard-evil",
    "/login",
    "/",
    "/api/auth/expired",
    "javascript:alert(1)",
    "/\t/evil.example/dashboard",
    "/dash\nboard",
    "%2F%2Fevil.example",
    "/%2F%2Fevil.example",
    "dashboard",
    "",
    undefined,
    ["/dashboard"],
  ]) {
    assert.equal(safeNext(unsafe), null, String(unsafe));
  }
  // Fragments are dropped; encoded traversal is normalized and must still land in the dashboard.
  assert.equal(safeNext("/dashboard/terminal#chart"), "/dashboard/terminal");
  assert.equal(safeNext("/dashboard/../login"), null);
  assert.equal(safeNext("/dashboard/%2e%2e/login"), null);
  // A path that only looks like a host stays a path on this site.
  assert.equal(safeNext("/dashboard/%2F%2Fevil.example"), "/dashboard/%2F%2Fevil.example");
});

test("signing in goes to a safe next, or the dashboard", () => {
  assert.equal(afterSignIn("/dashboard/settings"), "/dashboard/settings");
  assert.equal(afterSignIn("https://evil.example/dashboard"), "/dashboard");
  assert.equal(afterSignIn("//evil.example"), "/dashboard");
  assert.equal(afterSignIn(undefined), "/dashboard");
  assert.equal(afterSignIn(["/dashboard/settings"]), "/dashboard");
});

test("the landing page redirects on the cookie's presence alone", () => {
  assert.equal(landingRedirect(true), "/dashboard");
  assert.equal(landingRedirect(false), null);
});

test("sign-in pages send a valid session on and clear a refused one once", () => {
  const next = "/dashboard/terminal?interval=1h";
  assert.equal(authPageRedirect({ kind: "signed-in" }, next), next);
  assert.equal(authPageRedirect({ kind: "signed-in" }, "https://evil.example"), "/dashboard");
  assert.equal(
    authPageRedirect({ kind: "signed-out", stale: true }, next),
    "/api/auth/expired?next=%2Fdashboard%2Fterminal%3Finterval%3D1h",
  );
  assert.equal(
    authPageRedirect({ kind: "signed-out", stale: true }, "//evil.example"),
    "/api/auth/expired",
  );
  // No cookie, or an API that cannot answer: the page shows, so nothing can loop.
  assert.equal(authPageRedirect({ kind: "signed-out", stale: false }, next), null);
  assert.equal(authPageRedirect({ kind: "unavailable" }, next), null);
});

test("a dashboard page sends a refused cookie through the expired route", () => {
  assert.equal(
    signInHref({ stale: false }, "/dashboard/settings"),
    "/login?next=%2Fdashboard%2Fsettings",
  );
  assert.equal(
    signInHref({ stale: true }, "/dashboard/settings"),
    "/api/auth/expired?next=%2Fdashboard%2Fsettings",
  );
  assert.equal(expiredHref("https://evil.example"), "/api/auth/expired");
});

test("the expired route clears only a refused token and never loops", () => {
  const next = "/dashboard/portfolio";
  assert.deepEqual(expiredRedirect("refused", next), {
    to: "/login?next=%2Fdashboard%2Fportfolio&reason=expired",
    clear: true,
  });
  // Signed in again meanwhile: back where they were going, keeping the cookie.
  assert.deepEqual(expiredRedirect("valid", next), { to: next, clear: false });
  // An outage keeps the cookie and lands on sign in, which shows rather than redirecting again.
  assert.deepEqual(expiredRedirect("unknown", next), {
    to: "/login?next=%2Fdashboard%2Fportfolio",
    clear: false,
  });
  assert.deepEqual(expiredRedirect("none", null), { to: "/login", clear: false });
  assert.deepEqual(expiredRedirect("valid", "https://evil.example"), {
    to: "/dashboard",
    clear: false,
  });
  // The destination is always a path on this site.
  for (const check of ["valid", "refused", "unknown", "none"] as const) {
    for (const next of ["//evil.example", "https://evil.example", "/\\evil", "/dashboard"]) {
      const { to } = expiredRedirect(check, next);
      assert.match(to, /^\/(?!\/)/, `${check} ${next}`);
    }
  }
});

test("only a known reason is read from the query", () => {
  assert.equal(signInReason("expired"), "expired");
  assert.equal(signInReason("<script>"), undefined);
  assert.equal(signInReason(["expired"]), undefined);
});

test("login links carry only a safe return path", () => {
  assert.equal(
    loginHref("/dashboard/terminal?interval=1m"),
    "/login?next=%2Fdashboard%2Fterminal%3Finterval%3D1m",
  );
  assert.equal(loginHref("https://evil.example"), "/login");
  assert.equal(loginHref(), "/login");
  assert.equal(loginHref("/dashboard", { mode: "sign-up" }), "/signup?next=%2Fdashboard");
  assert.equal(
    loginHref("/dashboard", { reason: "expired" }),
    "/login?next=%2Fdashboard&reason=expired",
  );
});

test("a section contains its own pages only", () => {
  assert.equal(isWithin(ROUTES.terminal, ROUTES.dashboard), true);
  assert.equal(isWithin(ROUTES.dashboard, ROUTES.dashboard), true);
  assert.equal(isWithin("/dashboard-evil", ROUTES.dashboard), false);
  assert.equal(isWithin(ROUTES.login, ROUTES.dashboard), false);
});

test("new usernames and passwords are checked as the API checks them", async () => {
  const { passwordProblem, usernameProblem } = await import("../src/lib/credentials");
  assert.equal(usernameProblem(" Maya_Chen "), undefined);
  assert.equal(usernameProblem(""), "Choose a username.");
  for (const invalid of ["ab", "maya chen", "maya.chen", "mäya", "a".repeat(21)]) {
    assert.equal(
      usernameProblem(invalid),
      "Usernames are 3 to 20 letters, numbers or underscores.",
      invalid,
    );
  }
  assert.equal(passwordProblem("correct horse"), undefined);
  assert.equal(passwordProblem(""), "Choose a password.");
  assert.equal(passwordProblem("seven77"), "Use at least 8 characters.");
  // Characters, not UTF-16 units: eight emoji are eight characters.
  assert.equal(passwordProblem("😀".repeat(8)), undefined);
  assert.equal(passwordProblem("x".repeat(129)), "Use at most 128 characters.");
  assert.equal(passwordProblem("line\nbreak here"), "Passwords can't contain line breaks or tabs.");
});
