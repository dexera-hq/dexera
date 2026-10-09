import assert from "node:assert/strict";
import test from "node:test";
import { DwellGate } from "../src/components/bloub/dwell";
import { BotEngine } from "../src/components/bloub/engine/engine";
import { EXPRESSION_BY_ID } from "../src/components/bloub/engine/expressions";
import { lookTarget } from "../src/components/bloub/engine/gaze";
import { PROFILES } from "../src/components/bloub/engine/profiles";
import { nextAct } from "../src/components/bloub/playful";
import { settledMood, workingMood } from "../src/features/terminal/assistant-mood";
import type { Reply } from "../src/features/terminal/use-assistant";

test("the engine is a pure function of time, through state and look changes", () => {
  const engine = new BotEngine(
    100,
    "idle",
    EXPRESSION_BY_ID.get("neutral") ?? null,
    PROFILES.hexagon,
  );
  engine.setState("thinking", 1);
  engine.setLook({ yaw: 10, pitch: 5, mix: 1, spin: 0, wander: 0 }, 1.1);
  engine.setState("searching", 1.2);
  const later = engine.sample(1.5);
  const earlier = engine.sample(1.25);
  assert.deepEqual(engine.sample(1.5), later);
  assert.deepEqual(engine.sample(1.25), earlier);
  assert.notDeepEqual(earlier, later);
});

test("a non-finite look is refused and the last one kept", () => {
  const engine = new BotEngine();
  engine.setLook({ yaw: 12, pitch: 4, mix: 1, spin: 0, wander: 0 }, 0);
  const before = engine.sample(1);
  engine.setLook({ yaw: Number.NaN, pitch: 0, mix: 1, spin: 0, wander: 0 }, 0.5);
  const after = engine.sample(1);
  assert.deepEqual(after, before);
  assert.doesNotMatch(after.eyes.map((eye) => eye.matrix).join(), /NaN/);
});

test("the hexagon replaces the resting body only, never a state's own shape", () => {
  const ball = new BotEngine(100, "idle");
  const hexagon = new BotEngine(100, "idle", null, PROFILES.hexagon);
  assert.notEqual(hexagon.sample(1).bodyPath, ball.sample(1).bodyPath);
  ball.setState("thinking", 0);
  hexagon.setState("thinking", 0);
  // Past the morph, the thinking dots are the same whatever the resting body.
  assert.equal(hexagon.sample(2).bodyPath, ball.sample(2).bodyPath);
});

test("the gaze turns towards the pointer", () => {
  const right = lookTarget({ nx: 1, ny: 0, arrival: 1, pointer: true });
  const below = lookTarget({ nx: 0, ny: 1, arrival: 1, pointer: true });
  const centre = lookTarget({ nx: 0, ny: 0, arrival: 1, pointer: true });
  assert.ok(right.yaw > centre.yaw, "pointer on the right looks right");
  assert.ok(below.pitch < centre.pitch, "pointer below looks down");
  assert.equal(centre.spin, 0);
  assert.equal(lookTarget({ nx: 0, ny: 0, arrival: 0, pointer: false }).spin, 360);
});

test("each state holds for its dwell, then only the latest request shows", () => {
  const gate = new DwellGate(2000, "idle", 0);
  // Past the hold, a change shows at once.
  assert.equal(gate.request("thinking", 2500), "thinking");
  // During the hold, changes queue and only the latest survives.
  assert.equal(gate.request("searching", 3000), "thinking");
  assert.equal(gate.request("idle", 3500), "thinking");
  assert.equal(gate.wait(3500), 1000);
  // A flush that comes early (a timeout firing before the deadline) keeps the request pending.
  assert.equal(gate.flush(4000), "thinking");
  assert.equal(gate.wait(4000), 500);
  assert.equal(gate.flush(4500), "idle");
  assert.equal(gate.wait(4500), null);
  // Asking for what is already shown cancels the pending change.
  gate.request("wink", 5000);
  assert.equal(gate.request("idle", 5100), "idle");
  assert.equal(gate.wait(5100), null);
  assert.equal(gate.flush(7000), "idle");
});

const reply = (over: Partial<Reply>): Reply => ({
  id: "r",
  role: "assistant",
  reasoning: "",
  tools: [],
  text: "",
  citations: [],
  status: "streaming",
  createdAt: 0,
  ...over,
});

test("the avatar acts out a reply's progress", () => {
  assert.equal(workingMood(reply({})).state, "thinking");
  const tool = { id: 1, name: "market_candles", label: "Reading candles" } as const;
  assert.equal(workingMood(reply({ tools: [{ ...tool, status: "running" }] })).state, "searching");
  assert.deepEqual(workingMood(reply({ tools: [{ ...tool, status: "completed" }], text: "BTC" })), {
    state: "idle",
    expression: "attentive",
  });
  assert.equal(settledMood("error").expression, "sad");
  assert.equal(settledMood("stopped").expression, "sleepy");
  assert.equal(settledMood("done").expression, "neutral");
});

test("a resting avatar never plays the same act twice in a row", () => {
  let previous = null as ReturnType<typeof nextAct> | null;
  for (const roll of [0, 0, 0.5, 0.5, 0.99, 0.99]) {
    const act = nextAct(previous, () => roll);
    assert.notEqual(act, previous);
    previous = act;
  }
});
