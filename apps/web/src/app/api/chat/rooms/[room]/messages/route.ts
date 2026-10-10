import {
  API_LIMITS,
  getRoomMessages,
  isRoomMessageRequest,
  postRoomMessage,
  type RoomMessage,
  type RoomMessagePage,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute, integerParam, onlyParams, withJson } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A page of the room's messages, oldest first; `before` pages back. */
export const GET = apiRoute<RoomContext>(
  { event: "chat_messages_unavailable", domain: "chat" },
  async (request, context) => {
    const url = new URL(request.url);
    const before = integerParam(url.searchParams.get("before"), 1, Number.MAX_SAFE_INTEGER);
    if (!onlyParams(url, ["before"]) || before === null) return invalidRequest();
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withSession(async (token) =>
      resultResponse<RoomMessagePage>(
        await getRoomMessages(
          await apiTransport(),
          token,
          room,
          { before },
          {
            signal: request.signal,
          },
        ),
      ),
    );
  },
);

/** Posts a message to the room as the person. */
export const POST = apiRoute<RoomContext>(
  { event: "chat_post_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withJson(
      request,
      isRoomMessageRequest,
      (body) =>
        withSession(async (token) =>
          resultResponse<RoomMessage>(
            await postRoomMessage(await apiTransport(), token, room, body, {
              signal: request.signal,
            }),
            201,
          ),
        ),
      API_LIMITS.room_message_body_bytes,
    );
  },
);
