import type { AssistantEvent, Citation, ToolCall, ToolStatus } from "@dexera/api-client";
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
