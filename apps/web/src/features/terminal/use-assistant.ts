"use client";

import type { ChatMessage, Citation, InstrumentId, Interval, ToolCall } from "@dexera/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { partTokens, trimParts } from "@/components/arc/chat-thread/chat-thread";
import { goToLogin } from "@/lib/login";
import { SITE } from "@/lib/site";
import { ASSISTANT_HISTORY, ASSISTANT_MESSAGE_CHARS } from "@/lib/web-api";
import { assistantEvents, RequestFailed } from "./api";
import { clipQuestion, type QuestionPart, questionText } from "./assistant-attachments";
import { clip } from "./format";

export type AssistantContext = { instrument: InstrumentId; interval: Interval };

/** A tool call as the reply shows it: running until the API reports its result. */
export type ToolStep = ToolCall & {
  status: "running" | "completed" | "failed";
  summary?: string;
};

export type Turn =
  | {
      id: string;
      role: "user";
      /** The question with its attachments in place; the API reads them for the signed-in
       *  account. */
      parts: QuestionPart[];
      context: AssistantContext;
    }
  | {
      id: string;
      role: "assistant";
      /** The assistant's reasoning, shown apart from the answer. */
      reasoning: string;
      tools: ToolStep[];
      text: string;
      citations: Citation[];
      status: "streaming" | "done" | "stopped" | "error";
      error?: string;
      /** When the reply started, in epoch milliseconds. */
      createdAt: number;
    };

export type Reply = Extract<Turn, { role: "assistant" }>;

const CUT_OFF = "The reply was cut off. Try again.";
const FAILED = `${SITE.assistant} could not answer. Try again.`;

/** The history sent with a question: completed turns, newest last, within the API's limits. */
function history(turns: readonly Turn[]): ChatMessage[] {
  return turns
    .filter((turn) => turn.role === "user" || (turn.status === "done" && turn.text.trim()))
    .slice(-ASSISTANT_HISTORY)
    .map((turn) => ({
      role: turn.role,
      content: clip(
        turn.role === "user" ? questionText(turn.parts) : turn.text,
        ASSISTANT_MESSAGE_CHARS,
      ),
    }));
}

/** True while the reply is still reasoning or gathering evidence, before any answer text. */
export function isThinking(turn: Reply): boolean {
  return turn.status === "streaming" && !turn.text && turn.citations.length === 0;
}

/**
 * The conversation with the assistant. Each question, with any attached account data, streams
 * one reply: reasoning and tool calls, then citations, then text, then done. Nothing is stored server-side; the recent history goes with each question.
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
    const parts = clipQuestion(trimParts(question), ASSISTANT_MESSAGE_CHARS);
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
        if (event.type === "reasoning") {
          update((turn) => ({ ...turn, reasoning: turn.reasoning + event.text }));
        } else if (event.type === "tool_started") {
          update((turn) => ({
            ...turn,
            tools: [...turn.tools, { ...event.tool, status: "running" }],
          }));
        } else if (event.type === "tool_finished") {
          update((turn) => ({
            ...turn,
            tools: turn.tools.map((tool) =>
              tool.id === event.id
                ? { ...tool, status: event.status, summary: event.summary }
                : tool,
            ),
          }));
        } else if (event.type === "citation") {
          update((turn) => ({ ...turn, citations: [...turn.citations, event.citation] }));
        } else if (event.type === "delta") {
          update((turn) => ({ ...turn, text: turn.text + event.text }));
        } else if (event.type === "done") {
          update((turn) => ({ ...turn, status: "done" }));
        } else {
          update((turn) => ({ ...turn, status: "error", error: event.error.message }));
        }
      }
      update((turn) =>
        turn.status === "streaming" ? { ...turn, status: "error", error: CUT_OFF } : turn,
      );
    } catch (error) {
      if (request.signal.aborted) {
        update((turn) => ({ ...turn, status: "stopped" }));
      } else {
        // The session ended: sign in again and come back.
        if (error instanceof RequestFailed && error.status === 401) goToLogin();
        const message = error instanceof RequestFailed ? error.message : FAILED;
        update((turn) => ({ ...turn, status: "error", error: message }));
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
