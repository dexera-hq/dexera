import { actInRoom, getRoomPerson, isRoomActionRequest } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { personParam, roomParam, unknownPerson, unknownRoom } from "@/lib/server/chat";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ room: string; person: string }> };

/** One person in the room. */
export const GET = apiRoute<Context>(
  { event: "chat_person_unavailable", domain: "chat" },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    const person = await personParam(context);
    if (!person) return unknownPerson();
    return withSession(async (token) =>
      resultResponse(
        await getRoomPerson(await apiTransport(), token, room, person, { signal: request.signal }),
      ),
    );
  },
);

/** Moderates them, or changes what they are in the room. */
export const POST = apiRoute<Context>(
  { event: "chat_moderate_unavailable", domain: "chat", sameOrigin: true },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    const person = await personParam(context);
    if (!person) return unknownPerson();
    return withJson(request, isRoomActionRequest, (body) =>
      withSession(async (token) =>
        resultResponse(
          await actInRoom(await apiTransport(), token, room, person, body, {
            signal: request.signal,
          }),
        ),
      ),
    );
  },
);
