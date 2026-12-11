import assert from "node:assert/strict";
import test from "node:test";
import {
  type ApiTransport,
  ApiUnavailableError,
  createChatRoom,
  deleteChatRoom,
  deleteRoomMessage,
  editRoomMessage,
  fillPath,
  getRoomMessages,
  isCreateRoomRequest,
  isRoomEvent,
  isRoomId,
  openRoomStream,
  REACTIONS,
  readEventStream,
  setRoomReaction,
  setRoomTyping,
} from "../src/index";

const TOKEN = "t".repeat(43);
const ROOM = "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d";
const message = {
  id: 7,
  revision: 7,
  author: {
    id: "0b6f3a4e-8f1c-4e2a-9d5b-2c7e1f0a9b3d",
    name: "Trader 0B6F",
    mine: false,
    blocked: false,
  },
  body: "gm",
  sent_at_ms: 1_800_000_000_000,
  reactions: [],
  pings: [],
  reported: false,
};

function respond(status: number, body: unknown, seen: Request[] = []): ApiTransport {
  return {
    baseUrl: "https://api.internal",
    fetch: async (request) => {
      seen.push(request);
      const isStream = typeof body === "string";
      return new Response(isStream ? body : JSON.stringify(body), {
        status,
        headers: {
          "content-type": isStream ? "text/event-stream; charset=utf-8" : "application/json",
        },
      });
    },
  };
}

test("room ids and request bodies follow the contract", () => {
  assert.ok(isRoomId(ROOM));
  for (const invalid of [ROOM.toUpperCase(), "../rooms", `${ROOM}/stream`, ""]) {
    assert.equal(isRoomId(invalid), false, invalid);
  }
  assert.ok(isCreateRoomRequest({ name: "Alpha desk" }));
  assert.ok(isCreateRoomRequest({ name: "Alpha desk", password: "hunter22" }));
  assert.equal(isCreateRoomRequest({ name: "Alpha desk", password: "short" }), false);
  assert.equal(isCreateRoomRequest({ name: "ab" }), false);
  assert.equal(isCreateRoomRequest({ name: "Alpha desk", owner: "x" }), false);
});

test("paths fill and encode their parameters", () => {
  assert.equal(
    fillPath("/v1/chat/rooms/{room}/messages", { room: "a/b" }),
    "/v1/chat/rooms/a%2Fb/messages",
  );
  assert.throws(() => fillPath("/v1/chat/rooms/{room}/stream"));
});

test("chat requests carry the session, the room and the body", async () => {
  const seen: Request[] = [];
  const page = await getRoomMessages(
    respond(200, { messages: [message], has_more: false }, seen),
    TOKEN,
    ROOM,
    { before: 9 },
  );
  assert.ok(page.ok);
  assert.equal(page.data.messages[0]?.author.name, "Trader 0B6F");
  assert.equal(seen[0]?.url, `https://api.internal/v1/chat/rooms/${ROOM}/messages?before=9`);
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);

  const taken = await createChatRoom(
    respond(409, {
      error: { code: "room_name_taken", message: "That room name is taken. Choose another." },
    }),
    TOKEN,
    { name: "Alpha desk" },
  );
  assert.equal(taken.ok, false);
  assert.equal(!taken.ok && taken.error.code, "room_name_taken");

  await assert.rejects(
    createChatRoom(respond(201, { id: ROOM, name: "x" }), TOKEN, { name: "Alpha desk" }),
    ApiUnavailableError,
  );
});

test("a room is deleted with a 204, and a room someone else created is refused", async () => {
  const seen: Request[] = [];
  const deleted = await deleteChatRoom(respond(204, undefined, seen), TOKEN, ROOM);
  assert.deepEqual(deleted, { ok: true, status: 204, data: undefined });
  assert.equal(seen[0]?.method, "DELETE");
  assert.equal(seen[0]?.url, `https://api.internal/v1/chat/rooms/${ROOM}`);
  assert.equal(seen[0]?.headers.get("authorization"), `Bearer ${TOKEN}`);

  const refused = await deleteChatRoom(
    respond(403, {
      error: {
        code: "room_not_owned",
        message: "Only the person who created a room can delete it.",
      },
    }),
    TOKEN,
    ROOM,
  );
  assert.equal(!refused.ok && refused.error.code, "room_not_owned");
});

test("room streams yield validated events", async () => {
  const body = [
    "retry: 2000\n\n",
    `data: ${JSON.stringify({ type: "message", message })}\n\n`,
    'data: {"type":"deleted","id":6,"revision":8}\n\n',
    'data: {"type":"typing","people":["mira_k"]}\n\n',
    'data: {"type":"heartbeat"}\n\n',
  ].join("");
  const seen: Request[] = [];
  const result = await openRoomStream(respond(200, body, seen), TOKEN, ROOM, { after: 3 });
  assert.ok(result.ok);
  assert.equal(seen[0]?.url, `https://api.internal/v1/chat/rooms/${ROOM}/stream?after=3`);
  const events = [];
  for await (const event of readEventStream(result.data, isRoomEvent)) events.push(event);
  assert.deepEqual(
    events.map((event) => event.type),
    ["message", "deleted", "typing", "heartbeat"],
  );

  const forged = await openRoomStream(
    respond(
      200,
      `data: ${JSON.stringify({ type: "message", message: { ...message, id: 0 } })}\n\n`,
    ),
    TOKEN,
    ROOM,
    { after: 0 },
  );
  assert.ok(forged.ok);
  await assert.rejects(async () => {
    for await (const _ of readEventStream(forged.data, isRoomEvent)) {
      // The invalid event throws before it is yielded.
    }
  }, ApiUnavailableError);
});

test("authors edit and delete messages, and anyone reacts or shows they are typing", async () => {
  const seen: Request[] = [];
  const edited = await editRoomMessage(
    respond(200, { ...message, body: "gm all", edited_at_ms: 1_800_000_001_000 }, seen),
    TOKEN,
    ROOM,
    7,
    { body: "gm all" },
  );
  assert.ok(edited.ok);
  assert.equal(edited.data.edited_at_ms, 1_800_000_001_000);
  assert.equal(seen[0]?.method, "PATCH");
  assert.equal(seen[0]?.url, `https://api.internal/v1/chat/rooms/${ROOM}/messages/7`);
  assert.deepEqual(await seen[0]?.json(), { body: "gm all" });

  const deleted = await deleteRoomMessage(respond(204, undefined, seen), TOKEN, ROOM, 7);
  assert.deepEqual(deleted, { ok: true, status: 204, data: undefined });
  assert.equal(seen[1]?.method, "DELETE");

  const refused = await deleteRoomMessage(
    respond(403, {
      error: {
        code: "message_not_owned",
        message: "Only the person who wrote a message can change it.",
      },
    }),
    TOKEN,
    ROOM,
    7,
  );
  assert.equal(!refused.ok && refused.error.code, "message_not_owned");

  const reactions = [{ reaction: "fire", count: 2, mine: true }];
  for (const on of [true, false]) {
    const reacted = await setRoomReaction(
      respond(200, { ...message, reactions }, seen),
      TOKEN,
      ROOM,
      7,
      "fire",
      on,
    );
    assert.ok(reacted.ok);
    assert.equal(reacted.data.reactions[0]?.count, 2);
  }
  assert.deepEqual(
    seen.slice(2, 4).map((request) => [request.method, request.url]),
    [
      ["PUT", `https://api.internal/v1/chat/rooms/${ROOM}/messages/7/reactions/fire`],
      ["DELETE", `https://api.internal/v1/chat/rooms/${ROOM}/messages/7/reactions/fire`],
    ],
  );
  assert.deepEqual(REACTIONS, ["like", "love", "laugh", "wow", "sad", "fire", "rocket", "eyes"]);

  for (const on of [true, false]) {
    assert.deepEqual(await setRoomTyping(respond(204, undefined, seen), TOKEN, ROOM, on), {
      ok: true,
      status: 204,
      data: undefined,
    });
  }
  assert.deepEqual(
    seen.slice(4).map((request) => [request.method, request.url]),
    [
      ["PUT", `https://api.internal/v1/chat/rooms/${ROOM}/typing`],
      ["DELETE", `https://api.internal/v1/chat/rooms/${ROOM}/typing`],
    ],
  );
});
