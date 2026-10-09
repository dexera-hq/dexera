import assert from "node:assert/strict";
import test from "node:test";
import { type ChatPart, clipParts, partsText } from "../src/components/arc/chat-thread/parts";

const label = (id: string) => (id === "trade" ? "Latest trade" : id);

test("clipped parts fit the limit as their text is spelled", () => {
  const parts: ChatPart[] = ["Check ", { token: "trade" }, " now"];
  assert.deepEqual(clipParts(parts, 100, label), parts);
  assert.deepEqual(clipParts(parts, 21, label), ["Check ", { token: "trade" }, " no"]);
  // A token is whole or gone, and nothing after it stays.
  assert.deepEqual(clipParts(parts, 10, label), ["Check "]);
  for (const max of [0, 5, 18, 22]) {
    const text = partsText(clipParts(parts, max, label), label);
    assert.ok(Array.from(text).length <= max, `${max}: ${text}`);
  }
  // Code points, so an emoji is never split.
  assert.deepEqual(clipParts(["a😀b"], 2, label), ["a😀"]);
});
