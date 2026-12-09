import type {
  AssistantEvent,
  Citation,
  DeclineReason,
  ToolCall,
  ToolStatus,
} from "@dexera/api-client";
import type { Cooldown } from "@/components/cooldown/use-cooldown";

/** A tool call as the reply shows it: running until the API reports its result. */
export type ToolStep = ToolCall & {
  status: "running" | ToolStatus;
  summary?: string;
};

/** One reply of the assistant, built up from its event stream. */
export type Reply = {
  id: string;
  role: "assistant";
  /** The assistant's reasoning, shown apart from the answer. */
  reasoning: string;
  tools: ToolStep[];
  text: string;
  citations: Citation[];
  /** What the assistant declined to answer, such as a trade signal, before answering the rest. */
  declined?: DeclineReason;
  status: "streaming" | "done" | "stopped" | "error";
  /** Why it failed; with when the limit that refused the question ends, when one did. */
  failure?: { message: string } | Cooldown;
  /** When the reply started, in epoch milliseconds. */
  createdAt: number;
};

/** The reply after one event of its stream. */
export function applyEvent(reply: Reply, event: AssistantEvent): Reply {
  switch (event.type) {
    case "reasoning":
      return { ...reply, reasoning: reply.reasoning + event.text };
    case "tool_started":
      return { ...reply, tools: [...reply.tools, { ...event.tool, status: "running" }] };
    case "tool_finished":
      return {
        ...reply,
        tools: reply.tools.map((tool) =>
          tool.id === event.id ? { ...tool, status: event.status, summary: event.summary } : tool,
        ),
      };
    case "citation":
      return { ...reply, citations: [...reply.citations, event.citation] };
    case "declined":
      return { ...reply, declined: event.reason };
    case "delta":
      return { ...reply, text: reply.text + event.text };
    case "done":
      return { ...reply, status: "done" };
    case "error":
      return { ...reply, status: "error", failure: { message: event.error.message } };
    default:
      return event satisfies never;
  }
}

/** True while the reply is still reasoning or gathering evidence, before any answer text. */
export function isThinking(reply: Reply): boolean {
  return reply.status === "streaming" && !reply.text && reply.citations.length === 0;
}

/** The limit that refused the reply's question, or null when it answered or failed otherwise. */
export function replyLimit(reply: Reply): Cooldown | null {
  return reply.failure && "until" in reply.failure ? reply.failure : null;
}

/** Where a reply stands, as its status line names it. */
export type ReplyPhase =
  | "thinking"
  | "researching"
  | "writing"
  | "done"
  | "declined"
  | "stopped"
  | "refused"
  | "error";

/**
 * Where a reply stands: thinking, reading a source, writing, then how it ended. `written` says
 * whether the answer has finished appearing, as it keeps being written after the stream ends.
 */
export function replyPhase(reply: Reply, written: boolean): ReplyPhase {
  if (reply.status === "streaming") {
    if (reply.tools.some((tool) => tool.status === "running")) return "researching";
    return reply.text ? "writing" : "thinking";
  }
  if (reply.text && !written) return "writing";
  if (reply.status === "error") return replyLimit(reply) ? "refused" : "error";
  if (reply.status === "stopped") return "stopped";
  return reply.declined ? "declined" : "done";
}
