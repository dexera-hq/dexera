import { setRoomTyping } from "@dexera/api-client";
import { NextResponse } from "next/server";
import { apiTransport } from "@/lib/server/api";
import { type RoomContext, roomParam, unknownRoom } from "@/lib/server/chat";
import { apiRoute } from "@/lib/server/request";
import { failureResponse, noStore } from "@/lib/server/responses";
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
        if (!result.ok) return failureResponse(result);
        return new NextResponse(null, { status: 204, headers: noStore });
      });
    },
  );

export const PUT = typing(true);
export const DELETE = typing(false);
