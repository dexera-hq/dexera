import { openRoomStream } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute, cursorParam } from "@/lib/server/request";
import { eventStream, failureResponse, invalidRequest } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The room's messages after `after`, as they arrive; the API's event stream passed through. */
export const GET = apiRoute<RoomContext>(
  { event: "chat_stream_unavailable", domain: "chat" },
  async (request, context) => {
    // A revision; 0 before any was seen.
    const after = cursorParam(new URL(request.url), 0);
    if (after === null || after === undefined) return invalidRequest();
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withSession(async (token) => {
      const result = await openRoomStream(
        await apiTransport(),
        token,
        room,
        { after },
        {
          signal: request.signal,
        },
      );
      return result.ok ? eventStream(result.data) : failureResponse(result);
    });
  },
);
