import type { AccountId, RoomId } from "@dexera/api-client";
import { WEB_API } from "./web-api";
import { webEmpty } from "./web-client";

// What more than one feature asks of chat.

/** Blocks someone, or no longer. */
export function setBlocked(person: AccountId, on: boolean): Promise<void> {
  return webEmpty(WEB_API.chatBlock(person), { method: on ? "PUT" : "DELETE" });
}

/** Deletes a room with everything in it: one's own or, as staff, a public one. */
export function deleteRoom(room: RoomId): Promise<void> {
  return webEmpty(WEB_API.chatRoom(room), { method: "DELETE" });
}
