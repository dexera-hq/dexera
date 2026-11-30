import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  FLEXIBLE_PANES,
  PANE_IDS,
  PANES,
  parsePane,
  rememberPane,
  serializePane,
  startingPane,
} from "../src/lib/panes";
import { PHONE_LAYOUT } from "../src/lib/use-media";

test("a pane's cookie keeps its width and state, and rounds", () => {
  for (const id of PANE_IDS) {
    for (const collapsed of [true, false]) {
      const state = { width: PANES[id].initial, collapsed };
      assert.deepEqual(parsePane(id, serializePane(state)), state);
    }
  }
  assert.equal(serializePane({ width: 300.6, collapsed: false }), "expanded.301");
});

test("a missing or malformed cookie is the default, and a width is held to its limits", () => {
  const initial = { width: PANES.tools.initial, collapsed: false };
  for (const value of [
    undefined,
    "",
    "wide",
    "collapsed",
    "expanded.",
    "expanded.-1",
    "expanded.1e9",
    "x.400",
  ]) {
    assert.deepEqual(parsePane("tools", value), initial, String(value));
  }
  assert.equal(parsePane("tools", "expanded.0").width, PANES.tools.min);
  assert.equal(parsePane("tools", "collapsed.99999").width, PANES.tools.max);
});

test("without cookies a change still lasts as long as the page", () => {
  const served = { width: 416, collapsed: false };
  assert.deepEqual(startingPane("tools", served), served);
  // There is no document here, so the write throws as it does where cookies are blocked.
  rememberPane("tools", { width: 500, collapsed: true });
  assert.deepEqual(startingPane("tools", served), { width: 500, collapsed: true });
});

test("a section has room for every pane of the terminal at its least", () => {
  assert.ok(FLEXIBLE_PANES.section.min > FLEXIBLE_PANES.chart.min + PANES.tools.min);
  for (const id of PANE_IDS) {
    const { min, max, initial, collapsed } = PANES[id];
    assert.ok(collapsed < min && min <= initial && initial <= max, id);
  }
});

test("the dashboard's stylesheets stack at the phone breakpoint and no other", () => {
  const source = new URL("../src/", import.meta.url);
  const widths = ["components/panes", "features/dashboard", "features/terminal"].flatMap((folder) =>
    readdirSync(new URL(`${folder}/`, source))
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) =>
        [
          ...readFileSync(new URL(`${folder}/${file}`, source), "utf8").matchAll(
            /@media (\((?:max|min)-width:[^{]*\))/g,
          ),
        ].map(([, query]) => query),
      ),
  );
  assert.ok(widths.length >= 3);
  assert.deepEqual([...new Set(widths)], [PHONE_LAYOUT]);
});
