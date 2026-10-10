import { deleteChatRoom } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { failureResponse, noStore } from "@/lib/server/responses";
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
      if (!result.ok) return failureResponse(result);
      return new NextResponse(null, { status: 204, headers: noStore });
    });
  },
);
