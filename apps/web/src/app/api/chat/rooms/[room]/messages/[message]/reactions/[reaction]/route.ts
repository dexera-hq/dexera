import { type RoomMessage, setRoomReaction } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import {
  messageParam,
  type ReactionContext,
  reactionParam,
  roomParam,
  unknownMessage,
  unknownRoom,
} from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Adds (`PUT`) or removes (`DELETE`) the person's reaction to a message. */
const react = (on: boolean) =>
  apiRoute<ReactionContext>(
    { event: "chat_reaction_unavailable", domain: "chat", sameOrigin: true },
    async (request, context) => {
      const room = await roomParam(context);
      if (!room) return unknownRoom();
      const message = await messageParam(context);
      if (!message) return unknownMessage();
      const reaction = await reactionParam(context);
      if (!reaction) return invalidRequest();
      return withSession(async (token) =>
        resultResponse<RoomMessage>(
          await setRoomReaction(await apiTransport(), token, room, message, reaction, on, {
            signal: request.signal,
          }),
        ),
      );
    },
  );

export const PUT = react(true);
export const DELETE = react(false);
