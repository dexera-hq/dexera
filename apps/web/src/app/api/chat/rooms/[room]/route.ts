import { deleteChatRoom } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Deletes a room the person created, with its members and messages. */
export const DELETE = apiRoute<RoomContext>(
  { event: "chat_delete_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withSession(async (token) => {
      const result = await deleteChatRoom(await apiTransport(), token, room, {
        signal: request.signal,
      });
      return emptyResponse(result);
    });
  },
);
