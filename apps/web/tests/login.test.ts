import assert from "node:assert/strict";
import test from "node:test";
import { loginHref, safeNext } from "../src/lib/login";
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
});

test("login links carry only a safe return path", () => {
  assert.equal(
    loginHref("/dashboard/terminal?interval=1m"),
    "/login?next=%2Fdashboard%2Fterminal%3Finterval%3D1m",
  );
  assert.equal(loginHref("https://evil.example"), "/login");
  assert.equal(loginHref(), "/login");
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
