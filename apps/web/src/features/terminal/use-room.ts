"use client";

import {
  API_LIMITS,
  type MessageId,
  type Reaction,
  type Revision,
  type RoomId,
  type RoomMessage,
} from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { leaveIfSignedOut } from "@/lib/login";
import { endedOnTime, reconnectDelay, sleep } from "@/lib/sleep";
import { errorCode, failureMessage, isRefused, RequestFailed } from "@/lib/web-client";
import {
  deleteRoomMessage,
  editRoomMessage,
  fetchRoomMessages,
  roomEvents,
  sendRoomMessage,
  setReaction,
  setTyping,
} from "./api";
import { applyMessage, mergeMessages, restoreMessage, withoutMessage, withReaction } from "./rooms";
import type { Connection } from "./use-market";

/** Typing is renewed this often while the person types, inside the API's window. */
const TYPING_RENEW_MS = (API_LIMITS.room_typing_seconds * 1000) / 2;

export type RoomStatus =
  | { kind: "loading" }
  | { kind: "ready" }
  /** `gone` when the room cannot be opened any more, so retrying will not help. */
  | { kind: "error"; message: string; gone: boolean };

/**
 * One room's conversation: the newest page of history, then every change streamed as it
 * happens (new, edited and reacted-to messages, deletions) and who else is typing. Streams
 * reconnect with jittered backoff from the last revision the history or stream delivered, so
 * nothing is missed while disconnected. Older pages load on request.
 */
export function useRoom(room: RoomId) {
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

    /** Ends the conversation for a failure retrying cannot fix; false for any other. */
    const fatal = (error: unknown): boolean => {
      if (leaveIfSignedOut(error)) return true;
      if (isRefused(error)) {
        setStatus({ kind: "error", message: error.message, gone: error.status === 404 });
        return true;
      }
      return false;
    };

    void (async () => {
      try {
        const page = await fetchRoomMessages(room, undefined, signal);
        update((list) => mergeMessages(list, page.messages));
        streamed.current = Math.max(0, ...page.messages.map((message) => message.revision));
        setHasMore(page.has_more);
        setStatus({ kind: "ready" });
      } catch (error) {
        if (signal.aborted || fatal(error)) return;
        setStatus({
          kind: "error",
          message: failureMessage(error, "Messages could not load."),
          gone: false,
        });
        return;
      }

      let failures = 0;
      while (!signal.aborted) {
        let received = false;
        let told = false;
        const openedAt = Date.now();
        try {
          for await (const event of roomEvents(room, streamed.current, signal)) {
            if (event.type === "error") {
              told = true;
              throw new RequestFailed(event.error.message, 503);
            }
            if (!received) {
              // Each stream says who is typing from scratch.
              setTypingPeople([]);
              received = true;
            }
            failures = 0;
            setConnection("live");
            if (event.type === "message") {
              const { message } = event;
              streamed.current = Math.max(streamed.current, message.revision);
              update((list) => applyMessage(list, message));
            } else if (event.type === "deleted") {
              streamed.current = Math.max(streamed.current, event.revision);
              update((list) => withoutMessage(list, event.id));
            } else if (event.type === "typing") {
              setTypingPeople(event.people);
            }
          }
          // A stream that ends without a single event is failing, not finishing.
          if (!received) failures += 1;
        } catch (error) {
          if (signal.aborted || fatal(error)) return;
          // Cut off by the network or a limit, with nothing said to be wrong: go on at once.
          if (!received || told || !endedOnTime(failures, openedAt)) failures += 1;
        }
        if (endedOnTime(failures, openedAt)) continue;
        setConnection("reconnecting");
        setTypingPeople([]);
        await sleep(reconnectDelay(failures), signal);
      }
    })();

    return () => controller.abort();
  }, [room, attempt, update]);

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
      const message = await guard(sendRoomMessage(room, body, replyTo));
      update((list) => mergeMessages(list, [message]));
    },
    [room, guard, update],
  );

  /** Replaces the text of the person's own message. */
  const edit = useCallback(
    async (id: MessageId, body: string) => {
      const message = await guard(editRoomMessage(room, id, body));
      update((list) => mergeMessages(list, [message]));
    },
    [room, guard, update],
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

  /** Adds or removes the person's reaction: shown at once, then as the server counted it. A
   *  failure takes the guess back (`restoreMessage`). */
  const react = useCallback(
    async (id: MessageId, reaction: Reaction, on: boolean) => {
      const before = latest.current.find((message) => message.id === id);
      if (!before) return;
      update((list) =>
        list.map((item) => (item.id === id ? withReaction(item, reaction, on) : item)),
      );
      try {
        const message = await guard(setReaction(room, id, reaction, on));
        update((list) => mergeMessages(list, [message]));
      } catch (error) {
        update((list) => restoreMessage(list, before));
        throw error;
      }
    },
    [room, guard, update],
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

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return {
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
    retry,
  };
}
