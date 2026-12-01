import {
  type AccountId,
  API_ERRORS,
  isAccountId,
  isRoomId,
  type MessageId,
  REACTIONS,
  type Reaction,
  type ReportId,
  type RoomId,
} from "@dexera/api-client";
import { serialParam } from "./request";
import { failureResponse } from "./responses";

/** The `[room]` segment of a chat route. */
export type RoomContext = { params: Promise<{ room: string }> };

/**
 * The room a chat route names, or undefined when the segment is not a room id. A malformed id
 * names no room the person can open, so routes answer it as the API would: 404.
 */
export async function roomParam({ params }: RoomContext): Promise<RoomId | undefined> {
  const { room } = await params;
  return isRoomId(room) ? room : undefined;
}

/** The API's answer for a room the person cannot open, for a segment that names none. */
export const unknownRoom = () => failureResponse(API_ERRORS.unknown_room);

/** The `[room]` and `[message]` segments of a message route. */
export type MessageContext = { params: Promise<{ room: string; message: string }> };

/** The message a route names: a positive id, or undefined for anything else, which names no
 *  message, as the API answers. */
export async function messageParam({ params }: MessageContext): Promise<MessageId | undefined> {
  return serialParam((await params).message);
}

/** The API's answer for a message that does not exist, for a segment that names none. */
export const unknownMessage = () => failureResponse(API_ERRORS.unknown_message);

/** The segments of a reaction route. */
export type ReactionContext = {
  params: Promise<{ room: string; message: string; reaction: string }>;
};

/** The reaction a route names, or undefined when it names none the API knows. */
export async function reactionParam({ params }: ReactionContext): Promise<Reaction | undefined> {
  const { reaction } = await params;
  return REACTIONS.find((known) => known === reaction);
}

/** The person a route names, or undefined when the segment is not an account id. */
export async function personParam({
  params,
}: {
  params: Promise<{ person: string }>;
}): Promise<AccountId | undefined> {
  const { person } = await params;
  return isAccountId(person) ? person : undefined;
}

/** The API's answer for someone who is not there, for a segment that names nobody. */
export const unknownPerson = () => failureResponse(API_ERRORS.unknown_person);

/** The report a route names, or undefined when the segment is not a report id. */
export async function reportParam({
  params,
}: {
  params: Promise<{ report: string }>;
}): Promise<ReportId | undefined> {
  return serialParam((await params).report);
}

/** The API's answer for a report that is not there, for a segment that names none. */
export const unknownReport = () => failureResponse(API_ERRORS.unknown_report);
