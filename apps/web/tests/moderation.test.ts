import assert from "node:assert/strict";
import test from "node:test";
import type { RoomPerson } from "@dexera/api-client";
import { roomStops, SUSPENSION_STOPS } from "../src/components/moderation/standing";
import { acts, decisionOf, questions, receipt } from "../src/features/moderation/decision";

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

const WEEK = SUSPENSION_STOPS.findIndex(({ key }) => key === "7");
const ALL = { deletable: true, suspendable: true };
const REPORT = { kind: "message", person: "rex", room: "Hall" } as const;
const broken = { gone: true, stop: WEEK };

test("only what can be done is asked", () => {
  assert.deepEqual(questions(ALL), ["thing", "author", "review"]);
  assert.deepEqual(questions({ ...ALL, deletable: false }), ["author", "review"]);
  assert.deepEqual(questions({ deletable: false, suspendable: false }), ["review"]);
});

test("a receipt lists everything a decision does, and nothing else", () => {
  const lines = (...args: Parameters<typeof receipt>) => receipt(...args).map(({ text }) => text);
  assert.deepEqual(lines(broken, REPORT), ["Delete the message", "Suspend rex for 1 week"]);
  assert.deepEqual(lines({ gone: false, stop: SUSPENSION_STOPS.length - 1 }, REPORT), [
    "Suspend rex without an end",
  ]);
  assert.deepEqual(lines({ ...broken, stop: 0 }, { ...REPORT, kind: "room" }), ["Delete Hall"]);
  assert.deepEqual(lines({ gone: false, stop: 0 }, REPORT), []);
});

test("a decision drops what can no longer be done", () => {
  assert.equal(acts(decisionOf(broken, ALL)), true);
  assert.equal(acts(decisionOf(broken, { deletable: false, suspendable: false })), false);
});
