import assert from "node:assert/strict";
import test from "node:test";
import type { RoomPerson } from "@dexera/api-client";
import { roomStops, SUSPENSION_STOPS } from "../src/components/moderation/standing";
import { chosen, decisionOf, sentence } from "../src/features/moderation/decision";

const NOW = Date.UTC(2026, 11, 1);
const person = (fields: Partial<RoomPerson>): RoomPerson => ({
  id: "p",
  name: "rex",
  role: "member",
  staff: false,
  you: false,
  actions: [],
  ...fields,
});
const keys = (fields: Partial<RoomPerson>) => {
  const { stops, current } = roomStops(person(fields), NOW);
  return [stops.map(({ key }) => key).join(" "), stops[current]?.key];
};

test("the dial offers what the server allows, and always where someone stands", () => {
  assert.deepEqual(keys({}), ["clear", "clear"]);
  assert.deepEqual(keys({ actions: ["time_out", "remove", "ban"] }), [
    "clear 5 60 1440 10080 40320 removed banned",
    "clear",
  ]);
  // An owner can be timed out by staff, and never shut out.
  assert.deepEqual(keys({ actions: ["time_out"] }), ["clear 5 60 1440 10080 40320", "clear"]);
  // Removed, by someone who may ban them or let them in.
  assert.deepEqual(keys({ shut_out: "removed", actions: ["readmit", "ban"] }), [
    "clear removed banned",
    "removed",
  ]);
  // Banned, seen by a moderator, who cannot lift it.
  assert.deepEqual(keys({ shut_out: "banned" }), ["banned", "banned"]);
});

test("what is left of a timeout sits at the shortest stop that covers it", () => {
  const at = (minutes: number) =>
    keys({
      actions: ["time_out", "end_time_out"],
      timed_out_until_ms: NOW + minutes * 60_000,
    })[1];
  assert.equal(at(3), "5");
  assert.equal(at(5), "5");
  assert.equal(at(6), "60");
  assert.equal(at(40_320), "40320");
  assert.equal(at(-1), "clear");
});

test("lifting is ending the timeout, or letting back in", () => {
  const action = (fields: Partial<RoomPerson>) => roomStops(person(fields), NOW).stops[0]?.action;
  assert.equal(action({ actions: ["end_time_out"], timed_out_until_ms: NOW + 1 }), "end_time_out");
  assert.equal(action({ actions: ["readmit"], shut_out: "removed" }), "readmit");
});

test("a verdict says what it does, and drops what can no longer be done", () => {
  const report = { kind: "message", person: "rex", room: "Hall" } as const;
  const week = SUSPENSION_STOPS.findIndex(({ key }) => key === "7");
  const choice = { gone: true, stop: week, resolved: false };
  const both = decisionOf(choice, { deletable: true, suspendable: true });
  assert.equal(
    sentence(both, report),
    "rex is suspended from chat for 1 week, and the message is deleted for everyone, which can't be undone. The report closes as resolved.",
  );
  const none = decisionOf(choice, { deletable: false, suspendable: false });
  assert.equal(chosen(none), false);
  assert.match(sentence(none, report), /^Closes with nothing done/);
  assert.match(
    sentence({ gone: false, stop: SUSPENSION_STOPS.length - 1, resolved: false }, report),
    /^rex is suspended from chat without an end\./,
  );
  assert.match(
    sentence({ gone: true, stop: 0, resolved: false }, { ...report, kind: "room" }),
    /^Hall is deleted with every message in it/,
  );
});
