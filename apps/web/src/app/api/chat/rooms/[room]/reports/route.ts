import { getRoomReports } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Open reports of messages in the room. */
export const GET = apiRoute<RoomContext>(
  { event: "chat_room_reports_unavailable", domain: "chat" },
  async (request, context) => {
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withSession(async (token) =>
      resultResponse(
        await getRoomReports(await apiTransport(), token, room, { signal: request.signal }),
      ),
    );
  },
);
