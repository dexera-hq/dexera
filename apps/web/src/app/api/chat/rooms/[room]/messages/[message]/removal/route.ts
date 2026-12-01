import { isMessageRemoval, removeRoomMessage } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import {
  type MessageContext,
  messageParam,
  roomParam,
  unknownMessage,
  unknownRoom,
} from "@/lib/server/chat";
import { apiRoute, withJson } from "@/lib/server/request";
import { emptyResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Deletes someone else's message. */
export const POST = apiRoute<MessageContext>(
  { event: "chat_removal_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    const message = await messageParam(context);
    if (!message) return unknownMessage();
    return withJson(request, isMessageRemoval, (body) =>
      withSession(async (token) =>
        emptyResponse(
          await removeRoomMessage(await apiTransport(), token, room, message, body, {
            signal: request.signal,
          }),
        ),
      ),
    );
  },
);
