import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PANES,
  type PaneId,
  parsePane,
  rememberPane,
  serializePane,
  startingPane,
} from "../src/lib/ui-preferences";

const ids = Object.keys(PANES) as PaneId[];

test("a pane's cookie keeps its width and state, and rounds", () => {
  for (const id of ids) {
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
    "expanded.",
    "expanded.-1",
    "expanded.1e9",
    "x.400",
  ]) {
    assert.deepEqual(parsePane("tools", value), initial, String(value));
  }
  assert.equal(parsePane("tools", "expanded.0").width, PANES.tools.min);
  assert.equal(parsePane("tools", "collapsed.99999").width, PANES.tools.max);
  // What the sidebar's cookie held before it kept a width.
  assert.deepEqual(parsePane("sidebar", "collapsed"), {
    width: PANES.sidebar.initial,
    collapsed: true,
  });
});

test("without cookies a change still lasts as long as the page", () => {
  const served = { width: 416, collapsed: false };
  assert.deepEqual(startingPane("tools", served), served);
  // There is no document here, so the write throws as it does where cookies are blocked.
  rememberPane("tools", { width: 500, collapsed: true });
  assert.deepEqual(startingPane("tools", served), { width: 500, collapsed: true });
});
