import { leaveChatRoom, returnToChatRoom } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { emptyResponse, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Comes back to a public room the person left. */
export const PUT = apiRoute<RoomContext>(
  { event: "chat_return_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withSession(async (token) =>
      resultResponse(
        await returnToChatRoom(await apiTransport(), token, room, { signal: request.signal }),
      ),
    );
  },
);

/** Leaves the room. */
export const DELETE = apiRoute<RoomContext>(
  { event: "chat_leave_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withSession(async (token) =>
      emptyResponse(
        await leaveChatRoom(await apiTransport(), token, room, { signal: request.signal }),
      ),
    );
  },
);
