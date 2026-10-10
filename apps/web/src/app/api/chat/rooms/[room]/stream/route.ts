import { openRoomStream } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute, integerParam, onlyParams } from "@/lib/server/request";
import { eventStream, failureResponse, invalidRequest } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The room's messages after `after`, as they arrive; the API's event stream passed through. */
export const GET = apiRoute<RoomContext>(
  { event: "chat_stream_unavailable", domain: "chat" },
  async (request, context) => {
    const url = new URL(request.url);
    const after = integerParam(url.searchParams.get("after"), 0, Number.MAX_SAFE_INTEGER);
    if (!onlyParams(url, ["after"]) || after === null || after === undefined) {
      return invalidRequest();
    }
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
