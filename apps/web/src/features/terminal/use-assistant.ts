"use client";

import { API_LIMITS, type AssistantContext, type ChatMessage } from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { partTokens, trimParts } from "@/components/arc/chat-thread/chat-thread";
import { cooldownOf } from "@/components/cooldown/use-cooldown";
import { leaveIfSignedOut } from "@/lib/login";
import { SITE } from "@/lib/site";
import { failureMessage } from "@/lib/web-client";
import { assistantEvents } from "./api";
import { clipQuestion, type QuestionPart, questionText } from "./assistant-attachments";
import { clip } from "./format";
import { applyEvent, type Reply } from "./reply";

export type Turn =
  | {
      id: string;
      role: "user";
      /** The question with its attachments in place; the API reads them for the signed-in
       *  account. */
      parts: QuestionPart[];
      context: AssistantContext;
    }
  | Reply;

const CUT_OFF = "The reply was cut off. Try again.";
const FAILED = `${SITE.assistant} could not answer. Try again.`;

/** The history sent with a question: completed turns, newest last, within the API's limits. */
function history(turns: readonly Turn[]): ChatMessage[] {
  return turns
    .filter((turn) => turn.role === "user" || (turn.status === "done" && turn.text.trim()))
    .slice(-API_LIMITS.assistant_messages)
    .map((turn) => ({
      role: turn.role,
      content: clip(
        turn.role === "user" ? questionText(turn.parts) : turn.text,
        API_LIMITS.assistant_message_chars,
      ),
    }));
}

/**
 * The conversation with the assistant. Each question, with any attached account data, streams
 * one reply: reasoning and tool calls, then citations, then text, then done. Nothing is stored
 * server-side; the recent history goes with each question.
 */
export function useAssistant() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const controller = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  const busy = turns.some((turn) => turn.role === "assistant" && turn.status === "streaming");

  useEffect(() => () => controller.current?.abort(), []);

  const ask = useCallback(async (question: readonly QuestionPart[], context: AssistantContext) => {
    const parts = clipQuestion(trimParts(question), API_LIMITS.assistant_message_chars);
    if (parts.length === 0 || controller.current) return;
    const id = () => `turn-${++nextId.current}`;
    const user: Turn = { id: id(), role: "user", parts, context };
    const reply: Reply = {
      id: id(),
      role: "assistant",
      reasoning: "",
      tools: [],
      text: "",
      citations: [],
      status: "streaming",
      createdAt: Date.now(),
    };
    const messages = history([...turnsRef.current, user]);
    setTurns((current) => [...current, user, reply]);
    const update = (change: (turn: Reply) => Reply) =>
      setTurns((current) =>
        current.map((turn) =>
          turn.id === reply.id && turn.role === "assistant" ? change(turn) : turn,
        ),
      );

    const request = new AbortController();
    controller.current = request;
    try {
      const attachments = partTokens(parts);
      const body = { messages, context, ...(attachments.length ? { attachments } : {}) };
      for await (const event of assistantEvents(body, request.signal)) {
        update((turn) => applyEvent(turn, event));
      }
      update((turn) =>
        turn.status === "streaming" ? { ...turn, status: "error", error: CUT_OFF } : turn,
      );
    } catch (error) {
      if (request.signal.aborted) {
        update((turn) => ({ ...turn, status: "stopped" }));
      } else {
        // The session ended: sign in again and come back.
        leaveIfSignedOut(error);
        const cooldown = cooldownOf(error);
        update((turn) => ({
          ...turn,
          status: "error",
          error: cooldown?.message ?? failureMessage(error, FAILED),
          ...(cooldown ? { cooldown } : {}),
        }));
      }
    } finally {
      // A new conversation may have started another request since this one was aborted.
      if (controller.current === request) controller.current = null;
    }
  }, []);

  const stop = useCallback(() => controller.current?.abort(), []);

  /** Starts a new conversation: stops any reply in flight and forgets every turn. */
  const reset = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setTurns([]);
  }, []);

  return { turns, busy, ask, stop, reset };
}
