import {
  type ChatRoom,
  createChatRoom,
  getChatRooms,
  isCreateRoomRequest,
  type RoomDirectory,
} from "@dexera/api-client";
import { apiTransport } from "@/lib/server/api";
import { apiRoute, withJson } from "@/lib/server/request";
import { resultResponse } from "@/lib/server/responses";
import { withSession } from "@/lib/server/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Public rooms, the private rooms the person is in, and the name they chat as. */
export const GET = apiRoute({ event: "chat_rooms_unavailable", domain: "chat" }, (request) =>
  withSession(async (token) =>
    resultResponse<RoomDirectory>(
      await getChatRooms(await apiTransport(), token, { signal: request.signal }),
    ),
  ),
);

/** Creates a room owned by the person; a password makes it private. */
export const POST = apiRoute(
  { event: "chat_room_create_unavailable", domain: "chat", sameOrigin: true },
  (request) =>
    withJson(request, isCreateRoomRequest, (body) =>
      withSession(async (token) =>
        resultResponse<ChatRoom>(
          await createChatRoom(await apiTransport(), token, body, { signal: request.signal }),
          201,
        ),
      ),
    ),
);
