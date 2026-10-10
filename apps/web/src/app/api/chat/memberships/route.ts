import { type ChatRoom, isJoinRoomRequest, joinChatRoom } from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Joins a room by its name and password. */
export const POST = apiRoute(
  { event: "chat_join_unavailable", domain: "chat", sameOrigin: true },
  (request) =>
    withJson(request, isJoinRoomRequest, (body) =>
      withSession(async (token) =>
        resultResponse<ChatRoom>(
          await joinChatRoom(await apiTransport(), token, body, { signal: request.signal }),
        ),
      ),
    ),
);
