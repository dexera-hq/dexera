"use client";

import {
  type AccountId,
  API_LIMITS,
  API_RATE_LIMITS,
  type ChatRoom,
  type MessageId,
  type Reaction,
  type Revision,
  type RoomId,
  type RoomMessage,
} from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Connection } from "@/lib/follow";
import { followStream } from "@/lib/live-stream";
import { leaveIfSignedOut } from "@/lib/login";
import { sleep } from "@/lib/sleep";
import { SlidingLimit } from "@/lib/sliding-limit";
import {
  errorCode,
  failureMessage,
  isRateLimited,
  isRefused,
  patiently,
  type RequestFailed,
} from "@/lib/web-client";
import {
  deleteRoomMessage,
  editRoomMessage,
  fetchRoomMessages,
  roomEvents,
  sendRoomMessage,
  setReaction,
  setTyping,
} from "./api";
import {
  applyMessage,
  mergeMessages,
  withBlocked,
  withoutMessage,
  withReaction,
  withReported,
} from "./rooms";

/** Typing is renewed this often while the person types, inside the API's window. */
const TYPING_RENEW_MS = (API_LIMITS.room_typing_seconds * 1000) / 2;

export type RoomStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  /** `gone` when the room cannot be opened any more, so retrying will not help. */
  | { kind: "error"; message: string; gone: boolean };

/** Changes of mind about one reaction closer together than this are sent as one. */
const REACTION_MS = 400;

/** Where the person's own messages stand against the limit, in every room and panel. */
const posts = new SlidingLimit(API_RATE_LIMITS.post_message.quotas[0]);

/**
 * One room's conversation: the newest page of history, then every change streamed as it
 * happens (new, edited and reacted-to messages, deletions) and who else is typing. Streams
 * reconnect with jittered backoff from the last revision the history or stream delivered, so
 * nothing is missed while disconnected. Older pages load on request.
 */
export function useRoom(room: RoomId, onStanding: (room: ChatRoom) => void) {
  const standing = useRef(onStanding);
  standing.current = onStanding;
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [status, setStatus] = useState<RoomStatus>({ kind: "loading" });
  const [connection, setConnection] = useState<Connection>("connecting");
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [typing, setTypingPeople] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(messages);
  latest.current = messages;
  // Where the stream resumes: the highest revision it or the history delivered. The person's
  // own changes do not move it: others may have changed things before them meanwhile.
  const streamed = useRef<Revision>(0);
  const signalRef = useRef<AbortSignal | null>(null);
  const typingSent = useRef(0);
  // The reactions being saved, by message and kind, and how the person last left each.
  const reacting = useRef(new Map<string, { id: MessageId; reaction: Reaction; on: boolean }>());

  /** The message with the person's unsaved reactions, which a change from the server predates. */
  const ahead = useCallback((message: RoomMessage) => {
    let next = message;
    for (const { id, reaction, on } of reacting.current.values()) {
      if (id === message.id) next = withReaction(next, reaction, on);
    }
    return next;
  }, []);

  const update = useCallback((change: (list: RoomMessage[]) => RoomMessage[]) => {
    const next = change(latest.current);
    latest.current = next;
    setMessages(next);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    signalRef.current = signal;
    latest.current = [];
    streamed.current = 0;
    setMessages([]);
    setStatus({ kind: "loading" });
    setConnection("connecting");
    setHasMore(false);
    setTypingPeople([]);

    /** Ends the conversation for a failure retrying cannot fix. */
    const refused = (error: RequestFailed) =>
      setStatus({ kind: "error", message: error.message, gone: error.status === 404 });

    void (async () => {
      try {
        // A limit ends by itself, so the first page waits for it however long that is.
        const page = await patiently(
          () => fetchRoomMessages(room, undefined, signal),
          signal,
          true,
        );
        update((list) => mergeMessages(list, page.messages));
        streamed.current = Math.max(0, ...page.messages.map((message) => message.revision));
        setHasMore(page.has_more);
        setStatus({ kind: "ready" });
      } catch (error) {
        if (signal.aborted || leaveIfSignedOut(error)) return;
        if (isRefused(error)) return refused(error);
        setStatus({
          kind: "error",
          message: failureMessage(error, "Messages could not load."),
          gone: false,
        });
        return;
      }

      const end = await followStream({
        signal,
        open: () => roomEvents(room, streamed.current, signal),
        receive: (event, first) => {
          // Each stream says who is typing from scratch.
          if (first) setTypingPeople([]);
          setConnection("live");
          if (event.type === "message") {
            const { message } = event;
            streamed.current = Math.max(streamed.current, message.revision);
            // A copy from before the person's unsaved reactions keeps them.
            update((list) => applyMessage(list, ahead(message)));
          } else if (event.type === "deleted") {
            streamed.current = Math.max(streamed.current, event.revision);
            update((list) => withoutMessage(list, event.id));
          } else if (event.type === "standing") {
            standing.current(event.room);
          } else if (event.type === "reported") {
            update((list) => withReported(list, event.id, event.reported));
          } else if (event.type === "typing") {
            setTypingPeople(event.people);
          }
        },
        lost: () => {
          setConnection("reconnecting");
          setTypingPeople([]);
        },
      });
      if (end.kind === "refused") refused(end.error);
    })();

    return () => controller.abort();
  }, [room, attempt, update, ahead]);

  /** Signs out on an expired session; any other failure is the caller's to show. */
  const guard = useCallback(async <T>(request: Promise<T>): Promise<T> => {
    try {
      return await request;
    } catch (error) {
      leaveIfSignedOut(error);
      throw error;
    }
  }, []);

  /** Posts a message, as a reply when `replyTo` is set. It shows as soon as the server accepts
   *  it; the stream brings it too. Posting ends the person's typing. */
  const send = useCallback(
    async (body: string, replyTo?: number) => {
      typingSent.current = 0;
      const taken = posts.take(Date.now());
      try {
        const message = await guard(sendRoomMessage(room, body, replyTo));
        update((list) => mergeMessages(list, [ahead(message)]));
      } catch (error) {
        // The server said no, so nothing was counted there.
        if (errorCode(error)) posts.release(taken);
        throw error;
      }
    },
    [room, guard, update, ahead],
  );

  /** Replaces the text of the person's own message. */
  const edit = useCallback(
    async (id: MessageId, body: string) => {
      const message = await guard(editRoomMessage(room, id, body));
      update((list) => mergeMessages(list, [ahead(message)]));
    },
    [room, guard, update, ahead],
  );

  /** Deletes the person's own message. One already gone, deleted from another tab, counts. */
  const remove = useCallback(
    async (id: MessageId) => {
      try {
        await guard(deleteRoomMessage(room, id));
      } catch (error) {
        if (errorCode(error) !== "unknown_message") throw error;
      }
      update((list) => withoutMessage(list, id));
    },
    [room, guard, update],
  );

  /** Adds or removes the person's reaction: shown at once, then as the server counted it. While
   *  one is being saved, further toggles of it only change what is saved next. A failure takes the
   *  guess back. */
  const react = useCallback(
    async (id: MessageId, reaction: Reaction, on: boolean) => {
      const before = latest.current.find((message) => message.id === id);
      if (!before) return;
      const show = (next: boolean) =>
        update((list) =>
          list.map((item) => (item.id === id ? withReaction(item, reaction, next) : item)),
        );
      show(on);
      const key = `${id} ${reaction}`;
      const running = reacting.current.get(key);
      if (running) {
        running.on = on;
        return;
      }
      const wanted = { id, reaction, on };
      reacting.current.set(key, wanted);
      let saved = !on;
      let answer: RoomMessage | null = null;
      try {
        while (wanted.on !== saved) {
          const next = wanted.on;
          answer = await guard(setReaction(room, id, reaction, next));
          saved = next;
          await sleep(REACTION_MS, signalRef.current ?? new AbortController().signal);
        }
        const message = answer;
        reacting.current.delete(key);
        if (message) update((list) => mergeMessages(list, [ahead(message)]));
      } catch (error) {
        reacting.current.delete(key);
        show(saved);
        throw error;
      }
    },
    [room, guard, update, ahead],
  );

  /** Tells the room the person is typing (`draft` has text) or stopped. Renewals are spaced
   *  out, and failures only mean others see it late. */
  const draftChanged = useCallback(
    (draft: string) => {
      const now = Date.now();
      if (draft.trim()) {
        if (now - typingSent.current < TYPING_RENEW_MS) return;
        typingSent.current = now;
        setTyping(room, true).catch(() => {});
      } else if (typingSent.current) {
        typingSent.current = 0;
        setTyping(room, false).catch(() => {});
      }
    },
    [room],
  );

  /** Prepends the page before the oldest message shown. */
  const loadOlder = useCallback(async () => {
    const oldest = latest.current[0];
    const signal = signalRef.current;
    if (!oldest || !signal || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await fetchRoomMessages(room, oldest.id, signal);
      if (signal.aborted) return;
      update((list) => mergeMessages(list, page.messages));
      setHasMore(page.has_more);
    } catch (error) {
      leaveIfSignedOut(error);
      // A failed page keeps its button, to try again.
    } finally {
      setLoadingOlder(false);
    }
  }, [room, update, loadingOlder]);

  /** Shows what someone wrote as blocked, or no longer, once the server has it. */
  const showBlocked = useCallback(
    (person: AccountId, blocked: boolean) => update((list) => withBlocked(list, person, blocked)),
    [update],
  );

  /** Takes away a message someone else wrote, once the server deleted it. */
  const drop = useCallback((id: MessageId) => update((list) => withoutMessage(list, id)), [update]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    /** When the next message may go, or null when it may now. */
    nextPostAt: () => posts.fullUntil(Date.now()),
    messages,
    status,
    connection,
    hasMore,
    loadingOlder,
    typing,
    send,
    edit,
    remove,
    react,
    draftChanged,
    loadOlder,
    showBlocked,
    drop,
    retry,
  };
}
