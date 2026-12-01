import {
  type AccountId,
  API_LIMITS,
  type ChatRoom,
  type MessageId,
  type Reaction,
  type RoomId,
  type RoomMessage,
} from "@dexera/api-client";
import { charCount, overLimit } from "@/lib/text";

/** A message's element id in the conversation, which a reply's preview jumps to. */
export function messageElementId(id: MessageId): string {
  return `message-${id}`;
}

/** Finds any message's element: on it, or around a control inside it. */
export const MESSAGE_SELECTOR = '[id^="message-"]';

/** Words single spaced, as the API stores names. */
export function tidyName(value: string): string {
  return value.trim().split(/\s+/).filter(Boolean).join(" ");
}

/** "Use 3 to 40 characters." when `value` is outside the limits; otherwise undefined. */
export function lengthError(value: string, min: number, max: number): string | undefined {
  const count = charCount(value);
  return count < min || count > max ? `Use ${min} to ${max} characters.` : undefined;
}

/** Why a message's `cleanText` can't be sent or saved, as the API would refuse it; otherwise
 *  null. */
export function messageError(body: string): string | null {
  if (!body) return "A message can't be empty. Delete it instead.";
  return overLimit(body, API_LIMITS.room_message_chars);
}

/** `rooms` with `room` added or replaced, private rooms first, then by name, as the API lists
 *  them. */
export function withRoom(rooms: readonly ChatRoom[], room: ChatRoom): ChatRoom[] {
  return [...rooms.filter((item) => item.id !== room.id), room].sort(
    (a, b) =>
      Number(a.visibility === "public") - Number(b.visibility === "public") ||
      a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
  );
}

/** Which copy of a message to keep: the later revision, or the incoming one on a tie. */
const newer = (current: RoomMessage | undefined, incoming: RoomMessage) =>
  current && current.revision > incoming.revision ? current : incoming;

/**
 * `list` with `incoming` merged in, ordered by id. A message can arrive more than once (the
 * reply to a send and the stream both carry it), so each id is kept once, its latest revision
 * winning.
 */
export function mergeMessages(
  list: readonly RoomMessage[],
  incoming: readonly RoomMessage[],
): RoomMessage[] {
  if (incoming.length === 0) return list.slice();
  const byId = new Map(list.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, newer(byId.get(message.id), message));
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/**
 * `list` with a streamed message applied: a copy of one shown replaces it, and a message newer
 * than the oldest shown is added. A change to an older message is left out; its page brings it
 * as it is.
 */
export function applyMessage(list: readonly RoomMessage[], message: RoomMessage): RoomMessage[] {
  const oldest = list[0];
  const shown = list.some((item) => item.id === message.id);
  if (!shown && oldest !== undefined && message.id < oldest.id) return list.slice();
  return mergeMessages(list, [message]);
}

/** `rooms` without the room `id`. */
export function withoutRoom(rooms: readonly ChatRoom[], id: RoomId): ChatRoom[] {
  return rooms.filter((room) => room.id !== id);
}

/** `list` without the message `id`. */
export function withoutMessage(list: readonly RoomMessage[], id: MessageId): RoomMessage[] {
  return list.filter((message) => message.id !== id);
}

/** Messages from one author closer together than this share a run under one name. */
export const RUN_GAP_MS = 7 * 60_000;

/** Whether `message` starts a run under its author's name and picture: it is the first shown,
 *  the one before it is someone else's or long before, or it replies to a message. Usernames
 *  are unique, so they tell authors apart. */
export function startsRun(previous: RoomMessage | undefined, message: RoomMessage): boolean {
  return (
    previous === undefined ||
    previous.author.name !== message.author.name ||
    message.sent_at_ms - previous.sent_at_ms > RUN_GAP_MS ||
    message.reply !== undefined
  );
}

/** How reactions show, in the API's order. */
export const REACTION_EMOJI: Record<Reaction, string> = {
  like: "👍",
  love: "❤️",
  laugh: "😂",
  wow: "😮",
  sad: "😢",
  fire: "🔥",
  rocket: "🚀",
  eyes: "👀",
};

/** Accessible names for reactions. */
export const REACTION_NAMES: Record<Reaction, string> = {
  like: "Thumbs up",
  love: "Heart",
  laugh: "Laughing",
  wow: "Surprised",
  sad: "Sad",
  fire: "Fire",
  rocket: "Rocket",
  eyes: "Eyes",
};

/** The message with the person's reaction added (`on`) or removed, as the API will count it. */
export function withReaction(message: RoomMessage, reaction: Reaction, on: boolean): RoomMessage {
  const current = message.reactions.find((item) => item.reaction === reaction);
  if (on === (current?.mine ?? false)) return message;
  const reactions = current
    ? message.reactions
        .map((item) =>
          item.reaction === reaction
            ? { ...item, count: item.count + (on ? 1 : -1), mine: on }
            : item,
        )
        .filter((item) => item.count > 0)
    : [...message.reactions, { reaction, count: 1, mine: true }];
  return { ...message, reactions };
}

/** Who else is typing, as a sentence: one or two names, then three, then several people. */
export function typingLabel(people: readonly string[]): string {
  const [first, second, third] = people;
  if (first === undefined) return "";
  if (second === undefined) return `${first} is typing`;
  if (third === undefined) return `${first} and ${second} are typing`;
  if (people.length === 3) return `${first}, ${second} and ${third} are typing`;
  return "Several people are typing";
}

/** Someone the composer suggests after @. */
export interface MentionCandidate {
  name: string;
  avatar?: string;
  /** When they last wrote among the loaded messages; absent for someone only typing. */
  lastAt?: number;
  typing: boolean;
}

/** A username, as `@name` mentions spell it; older generated names have a space and cannot be. */
const USERNAME = /^[A-Za-z0-9_]{3,20}$/;

/**
 * The people a message can mention: whoever is typing, then the authors of the loaded messages,
 * most recent first, each once. The person themselves and names no mention can spell are left out.
 */
export function mentionCandidates(
  messages: readonly RoomMessage[],
  typing: readonly string[],
): MentionCandidate[] {
  const people = new Map<string, MentionCandidate>();
  for (const name of typing) people.set(name, { name, typing: true });
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (!message || message.author.mine || message.author.blocked) continue;
    const { name, avatar } = message.author;
    const known = people.get(name);
    if (known?.lastAt !== undefined) continue;
    people.set(name, {
      name,
      avatar: avatar ?? undefined,
      lastAt: message.sent_at_ms,
      typing: known?.typing ?? false,
    });
  }
  return [...people.values()].filter((person) => USERNAME.test(person.name));
}

/** The messages with everything `person` wrote marked as blocked, or no longer. */
export function withBlocked(
  list: readonly RoomMessage[],
  person: AccountId,
  blocked: boolean,
): RoomMessage[] {
  const mark = <T extends RoomMessage["author"]>(author: T): T =>
    author.id === person ? { ...author, blocked } : author;
  return list.map((message) => ({
    ...message,
    author: mark(message.author),
    ...(message.reply ? { reply: { ...message.reply, author: mark(message.reply.author) } } : {}),
  }));
}

/** The messages with one marked as reported, or no longer. */
export function withReported(
  list: readonly RoomMessage[],
  id: MessageId,
  reported: boolean,
): RoomMessage[] {
  return list.map((message) => (message.id === id ? { ...message, reported } : message));
}

/** Who else wrote lately, the latest first. */
export function recentAuthors(messages: readonly RoomMessage[]): RoomMessage["author"][] {
  const authors = new Map<string, RoomMessage["author"]>();
  for (const { author } of messages.toReversed())
    if (!author.mine && !authors.has(author.id)) authors.set(author.id, author);
  return [...authors.values()];
}
