import { setRoomTyping } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Shows the person typing in the room for a few seconds (`PUT`), or stops (`DELETE`). */
const typing = (on: boolean) =>
  apiRoute<RoomContext>(
    { event: "chat_typing_unavailable", domain: "chat", sameOrigin: true },
    async (request, context) => {
      const room = await roomParam(context);
      if (!room) return unknownRoom();
      return withSession(async (token) => {
        const result = await setRoomTyping(await apiTransport(), token, room, on, {
          signal: request.signal,
        });
        return emptyResponse(result);
      });
    },
  );

export const PUT = typing(true);
export const DELETE = typing(false);
