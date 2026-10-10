import {
  API_LIMITS,
  deleteRoomMessage,
  editRoomMessage,
  isRoomMessageEdit,
  type RoomMessage,
} from "@dexera/api-client";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";
import {
  type MessageContext,
  messageParam,
  roomParam,
  unknownMessage,
  unknownRoom,
} from "@/lib/server/chat";
import { apiRoute, withJson } from "@/lib/server/request";
import { failureResponse, noStore, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Replaces the text of a message the person wrote. */
export const PATCH = apiRoute<MessageContext>(
  { event: "chat_edit_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    const message = await messageParam(context);
    if (!message) return unknownMessage();
    return withJson(
      request,
      isRoomMessageEdit,
      (body) =>
        withSession(async (token) =>
          resultResponse<RoomMessage>(
            await editRoomMessage(await apiTransport(), token, room, message, body, {
              signal: request.signal,
            }),
          ),
        ),
      API_LIMITS.room_message_body_bytes,
    );
  },
);

/** Deletes a message the person wrote. */
export const DELETE = apiRoute<MessageContext>(
  { event: "chat_unsay_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    const message = await messageParam(context);
    if (!message) return unknownMessage();
    return withSession(async (token) => {
      const result = await deleteRoomMessage(await apiTransport(), token, room, message, {
        signal: request.signal,
      });
      if (!result.ok) return failureResponse(result);
      return new NextResponse(null, { status: 204, headers: noStore });
    });
  },
);
