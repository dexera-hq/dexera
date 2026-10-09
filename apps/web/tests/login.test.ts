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
