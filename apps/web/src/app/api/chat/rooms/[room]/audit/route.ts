import { getRoomAudit } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute, beforeParam } from "@/lib/server/request";
import { invalidRequest, resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** What was done in the room, newest first. */
export const GET = apiRoute<RoomContext>(
  { event: "chat_audit_unavailable", domain: "chat" },
  async (request, context) => {
    const before = beforeParam(new URL(request.url));
    if (before === null) return invalidRequest();
    const room = await roomParam(context);
    if (!room) return unknownRoom();
    return withSession(async (token) =>
      resultResponse(
        await getRoomAudit(
          await apiTransport(),
          token,
          room,
          { before },
          { signal: request.signal },
        ),
      ),
    );
  },
);
