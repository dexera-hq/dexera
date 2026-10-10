import assert from "node:assert/strict";
import test from "node:test";
import { API_LIMITS, type ChatRoom, type RoomMessage } from "@dexera/api-client";
import {
  applyMessage,
  lengthError,
  mentionCandidates,
  mergeMessages,
  messageError,
  RUN_GAP_MS,
  restoreMessage,
  startsRun,
  tidyName,
  typingLabel,
  withoutMessage,
  withoutRoom,
  withReaction,
  withRoom,
} from "../src/features/terminal/rooms";
import { cleanText } from "../src/lib/text";

const message = (id: number, body = `message ${id}`, revision = id): RoomMessage => ({
  id,
  revision,
  author: { name: "Trader 0B6F", mine: false },
  body,
  sent_at_ms: 1_800_000_000_000 + id,
  reactions: [],
});

const room = (name: string, visibility: ChatRoom["visibility"] = "public"): ChatRoom => ({
  id: `00000000-0000-4000-8000-${String(name.length).padStart(12, "0")}`,
  name,
  visibility,
  owned: false,
});

test("messages merge in id order, each id once at its latest revision", () => {
  const list = [message(1), message(3)];
  const merged = mergeMessages(list, [message(4), message(2), message(3, "edited", 9)]);
  assert.deepEqual(
    merged.map((item) => item.id),
    [1, 2, 3, 4],
  );
  assert.equal(merged[2]?.body, "edited");
  // A late copy of an older revision, such as a slow reply to a send, does not undo a change.
  assert.equal(mergeMessages(merged, [message(3, "stale", 4)])[2]?.body, "edited");
  assert.notEqual(mergeMessages(list, []), list);
});

test("streamed changes update what is shown and skip older messages not loaded", () => {
  const list = [message(5), message(7)];
  assert.equal(applyMessage(list, message(5, "edited", 12))[0]?.body, "edited");
  assert.deepEqual(
    applyMessage(list, message(9)).map((item) => item.id),
    [5, 7, 9],
  );
  // An edit to a message before the oldest loaded waits for its page.
  assert.deepEqual(
    applyMessage(list, message(2, "edited", 13)).map((item) => item.id),
    [5, 7],
  );
  assert.deepEqual(
    withoutMessage(list, 5).map((item) => item.id),
    [7],
  );
});

test("a run of messages by one author shows their name once", () => {
  const from = (id: number, name: string): RoomMessage => ({
    ...message(id),
    author: { name, mine: false },
  });
  const list = [from(1, "maya"), from(2, "maya"), from(3, "fern"), from(4, "maya")];
  assert.deepEqual(
    list.map((item, index) => startsRun(list[index - 1], item)),
    [true, false, true, true],
  );
  // A reply, or a message long after the last, starts its own run.
  const reply = { ...from(5, "maya"), reply: { id: 3, author: { name: "fern", mine: false } } };
  assert.equal(startsRun(from(4, "maya"), reply), true);
  const later = { ...from(6, "maya"), sent_at_ms: from(4, "maya").sent_at_ms + RUN_GAP_MS + 1 };
  assert.equal(startsRun(from(4, "maya"), later), true);
});

test("@ suggests whoever is typing, then recent authors, each once", () => {
  const from = (id: number, name: string, mine = false): RoomMessage => ({
    ...message(id),
    author: { name, mine },
  });
  const list = [from(1, "fern"), from(2, "maya"), from(3, "Trader 0B6F"), from(4, "me", true)];
  const people = mentionCandidates([...list, from(5, "fern")], ["kai_9", "maya"]);
  assert.deepEqual(
    people.map((person) => [person.name, person.typing]),
    [
      ["kai_9", true],
      ["maya", true],
      ["fern", false],
    ],
  );
  // Each author is dated by their latest message; the person and generated names are left out.
  assert.equal(people[2]?.lastAt, from(5, "fern").sent_at_ms);
  assert.equal(people[1]?.lastAt, from(2, "maya").sent_at_ms);
});

test("reactions toggle as the API counts them", () => {
  const liked = withReaction(message(1), "like", true);
  assert.deepEqual(liked.reactions, [{ reaction: "like", count: 1, mine: true }]);
  assert.equal(withReaction(liked, "like", true), liked);
  const shared = {
    ...message(1),
    reactions: [{ reaction: "fire" as const, count: 2, mine: false }],
  };
  assert.deepEqual(withReaction(shared, "fire", true).reactions, [
    { reaction: "fire", count: 3, mine: true },
  ]);
  assert.deepEqual(withReaction(liked, "like", false).reactions, []);
});

test("typing names one, two or three people, then several", () => {
  assert.equal(typingLabel([]), "");
  assert.equal(typingLabel(["mira_k"]), "mira_k is typing");
  assert.equal(typingLabel(["mira_k", "fernwood"]), "mira_k and fernwood are typing");
  assert.equal(typingLabel(["a_1", "b_2", "c_3"]), "a_1, b_2 and c_3 are typing");
  assert.equal(typingLabel(["a_1", "b_2", "c_3", "d_4"]), "Several people are typing");
});

test("names are tidied and measured as the API measures them", () => {
  assert.equal(tidyName("  Alpha   desk \n"), "Alpha desk");
  assert.equal(lengthError("ab", 3, 40), "Use 3 to 40 characters.");
  assert.equal(lengthError("abc", 3, 40), undefined);
  // An emoji is one character to the API, though two UTF-16 units.
  assert.equal(lengthError("😀😀😀", 3, 3), undefined);
});

test("sent and edited text is checked as the API checks a message", () => {
  const max = API_LIMITS.room_message_chars;
  assert.equal(messageError(""), "A message can't be empty. Delete it instead.");
  assert.equal(messageError("x".repeat(max)), null);
  assert.equal(messageError("x".repeat(max + 1)), `Keep it to ${max} characters.`);
  // Emoji count once each, as the API counts them, so a full message of them still fits.
  assert.equal(messageError("😀".repeat(max)), null);
  // Text is trimmed as the API stores it, and a lone surrogate, which its parser rejects, replaced.
  assert.equal(cleanText("  gm \n"), "gm");
  assert.equal(cleanText("a\ud800b"), "a\ufffdb");
});

test("a failed guess is taken back unless the server sent a newer copy", () => {
  const before = message(3);
  const guessed = withReaction(before, "fire", true);
  assert.deepEqual(restoreMessage([message(2), guessed], before), [message(2), before]);
  // The stream delivered an edit meanwhile, at a later revision: it stays.
  const newer = message(3, "edited", 9);
  assert.deepEqual(restoreMessage([newer], before), [newer]);
});

test("a deleted room leaves the list", () => {
  const alpha = room("alpha");
  assert.deepEqual(
    withoutRoom([alpha, room("Zeta")], alpha.id).map((item) => item.name),
    ["Zeta"],
  );
});

test("joined rooms take their place in the list", () => {
  const rooms = [room("Zeta"), room("alpha")];
  const next = withRoom(rooms, room("Secret", "private"));
  assert.deepEqual(
    next.map((item) => item.name),
    ["Secret", "alpha", "Zeta"],
  );
  assert.equal(withRoom(next, room("Secret", "private")).length, 3);
});

test("accounts show their username and picture", async () => {
  const { avatarSrc, displayName } = await import("../src/lib/account");
  assert.equal(displayName({ email: "maya@example.com", username: "Maya_Chen" }), "Maya_Chen");
  // An account made before usernames existed shows its address up to the @, to itself only.
  assert.equal(displayName({ email: "early@example.com" }), "early");
  const avatar = "1b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d";
  assert.deepEqual(avatarSrc(avatar), { src: `/api/avatars/${avatar}` });
  assert.deepEqual(avatarSrc(undefined), {});
});
