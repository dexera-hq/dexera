import {
  type AssistantEvent,
  type AssistantRequest,
  type CandleQuery,
  type CandleSeries,
  type ChatRoom,
  type CreateRoomRequest,
  type InstrumentId,
  type InstrumentList,
  type Interval,
  isAssistantEvent,
  isCandleSeries,
  isChatRoom,
  isInstrumentList,
  isMarketEvent,
  isRoomDirectory,
  isRoomEvent,
  isRoomMessage,
  isRoomMessagePage,
  isWatchlistEvent,
  type JoinRoomRequest,
  type MarketEvent,
  type Reaction,
  type RoomDirectory,
  type RoomEvent,
  type RoomId,
  type RoomMessage,
  type RoomMessagePage,
  readEventStream,
  type WatchlistEvent,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson, webStream, withQuery } from "@/lib/web-client";

export function fetchInstruments(signal?: AbortSignal): Promise<InstrumentList> {
  return webJson(WEB_API.marketInstruments, isInstrumentList, { signal });
}

export function fetchCandles(query: CandleQuery, signal?: AbortSignal): Promise<CandleSeries> {
  return webJson(withQuery(WEB_API.marketCandles, query), isCandleSeries, { signal });
}

/** Live updates until the server ends the stream (about ten minutes) or `signal` aborts. */
export async function* marketEvents(
  instrument: InstrumentId,
  interval: Interval,
  signal: AbortSignal,
): AsyncGenerator<MarketEvent> {
  const path = withQuery(WEB_API.marketStream, { instrument, interval });
  yield* readEventStream(await webStream(path, { signal }), isMarketEvent);
}

/** One streamed assistant reply. The session cookie authenticates it. */
export async function* assistantEvents(
  request: AssistantRequest,
  signal: AbortSignal,
): AsyncGenerator<AssistantEvent> {
  const body = await webStream(WEB_API.assistant, { method: "POST", json: request, signal });
  yield* readEventStream(body, isAssistantEvent);
}

/** A saved list's prices until the server ends the stream (within two minutes) or `signal` aborts. */
export async function* watchlistEvents(
  list: string,
  signal: AbortSignal,
): AsyncGenerator<WatchlistEvent> {
  const path = withQuery(WEB_API.watchlistStream, { list });
  yield* readEventStream(await webStream(path, { signal }), isWatchlistEvent);
}

/** Public rooms and the private rooms the person is in. */
export function fetchRooms(signal?: AbortSignal): Promise<RoomDirectory> {
  return webJson(WEB_API.chatRooms, isRoomDirectory, { signal });
}

export function createRoom(body: CreateRoomRequest): Promise<ChatRoom> {
  return webJson(WEB_API.chatRooms, isChatRoom, { method: "POST", json: body, expect: 201 });
}

/** Deletes a room the person created. */
export function deleteRoom(room: RoomId): Promise<void> {
  return webEmpty(WEB_API.chatRoom(room), { method: "DELETE" });
}

/** Joins a room by its name and password. */
export function joinRoom(body: JoinRoomRequest): Promise<ChatRoom> {
  return webJson(WEB_API.chatMemberships, isChatRoom, { method: "POST", json: body });
}

/** The newest page of the room's messages, or the page before message `before`. */
export function fetchRoomMessages(
  room: RoomId,
  before: number | undefined,
  signal?: AbortSignal,
): Promise<RoomMessagePage> {
  return webJson(withQuery(WEB_API.chatMessages(room), { before }), isRoomMessagePage, { signal });
}

/** Posts a message, as a reply to message `replyTo` when given. */
export function sendRoomMessage(
  room: RoomId,
  body: string,
  replyTo?: number,
): Promise<RoomMessage> {
  return webJson(WEB_API.chatMessages(room), isRoomMessage, {
    method: "POST",
    json: replyTo === undefined ? { body } : { body, reply_to: replyTo },
    expect: 201,
  });
}

/** Replaces the text of the person's own message. */
export function editRoomMessage(room: RoomId, message: number, body: string): Promise<RoomMessage> {
  return webJson(WEB_API.chatMessage(room, message), isRoomMessage, {
    method: "PATCH",
    json: { body },
  });
}

/** Deletes the person's own message. */
export function deleteRoomMessage(room: RoomId, message: number): Promise<void> {
  return webEmpty(WEB_API.chatMessage(room, message), { method: "DELETE" });
}

/** Adds (`on`) or removes the person's reaction; the message as they now see it. */
export function setReaction(
  room: RoomId,
  message: number,
  reaction: Reaction,
  on: boolean,
): Promise<RoomMessage> {
  return webJson(WEB_API.chatReaction(room, message, reaction), isRoomMessage, {
    method: on ? "PUT" : "DELETE",
  });
}

/** Shows the person typing in the room for a few seconds, or stops. */
export function setTyping(room: RoomId, on: boolean): Promise<void> {
  return webEmpty(WEB_API.chatTyping(room), {
    method: on ? "PUT" : "DELETE",
    // Late, it would say something untrue.
    patient: false,
  });
}

/** The room's changes after revision `after` as they happen, until the server ends the stream
 *  (every minute or so) or `signal` aborts. */
export async function* roomEvents(
  room: RoomId,
  after: number,
  signal: AbortSignal,
): AsyncGenerator<RoomEvent> {
  const path = withQuery(WEB_API.chatStream(room), { after });
  yield* readEventStream(await webStream(path, { signal }), isRoomEvent);
}
