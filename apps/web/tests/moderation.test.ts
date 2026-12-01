import assert from "node:assert/strict";
import test from "node:test";
import {
  API_LIMITS,
  isPlatformActionRequest,
  isReportRequest,
  isRoomActionRequest,
  type RoomPerson,
} from "@dexera/api-client";
import {
  because,
  roomStops,
  SUSPENSION_STOPS,
  suspendedAt,
  suspending,
  suspensionStop,
  TIME_OUTS,
} from "../src/components/moderation/standing";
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

test("the dials reach exactly as far as the API allows", () => {
  assert.equal(TIME_OUTS.at(-1)?.minutes, API_LIMITS.time_out_minutes);
  const days = SUSPENSION_STOPS.map((stop) => stop.days ?? 0);
  assert.equal(Math.max(...days), API_LIMITS.suspension_days);
});

test("what is left of a suspension sits at the shortest stop that covers it", () => {
  const at = (days: number | null) =>
    suspensionStop(
      suspendedAt({ suspended: true, suspended_until_ms: days && NOW + days * 86_400_000 }, NOW),
    ).key;
  assert.equal(at(0.5), "1");
  assert.equal(at(7), "7");
  assert.equal(at(8), "30");
  assert.equal(at(null), "none");
  assert.equal(suspendedAt({ suspended: false }, NOW), 0);
});

test("a request carries a reason and an end only when there are any", () => {
  assert.deepEqual(because("  "), {});
  assert.deepEqual(suspending(suspensionStop(WEEK), " raid "), {
    action: "suspend",
    days: 7,
    reason: "raid",
  });
  assert.deepEqual(suspending(suspensionStop(SUSPENSION_STOPS.length - 1), ""), {
    action: "suspend",
  });
  const timeOut = roomStops(person({ actions: ["time_out"] }), NOW).stops[1];
  assert.deepEqual(timeOut?.request(""), { action: "time_out", minutes: 5 });
});

test("a request says what its action takes and nothing else", () => {
  assert.ok(isRoomActionRequest({ action: "time_out", minutes: 5 }));
  assert.ok(!isRoomActionRequest({ action: "time_out" }));
  assert.ok(!isRoomActionRequest({ action: "ban", minutes: 5 }));
  assert.ok(!isRoomActionRequest({ action: "delete_message" }));
  assert.ok(isPlatformActionRequest({ action: "suspend" }));
  assert.ok(!isPlatformActionRequest({ action: "set_role" }));
  const room = "00000000-0000-4000-8000-000000000000";
  const report = (subject: object) => isReportRequest({ room, reason: "spam", subject });
  assert.ok(report({ kind: "message", message: 1 }));
  assert.ok(report({ kind: "room" }));
  assert.ok(!report({ kind: "room", message: 1 }));
  assert.ok(!report({ kind: "person" }));
});
