import { useEffect, useState } from "react";
import type { BloubState, ExpressionId } from "@/components/bloub/bloub-avatar";
import type { Reply } from "./use-assistant";

/** What the assistant's avatar shows: an animation state and, at rest, an expression. */
export type Mood = { state: BloubState; expression: ExpressionId };

/** How a reply that has finished looks, and how its avatar stays in the transcript. */
export function settledMood(status: Reply["status"]): Mood {
  if (status === "error") return { state: "idle", expression: "sad" };
  if (status === "stopped") return { state: "idle", expression: "sleepy" };
  return { state: "idle", expression: "neutral" };
}

/**
 * The avatar while a reply streams: dots while it reasons, orbiting rings while a tool runs,
 * and an attentive face while the answer is written.
 */
export function workingMood(reply: Reply): Mood {
  if (reply.tools.some((tool) => tool.status === "running")) {
    return { state: "searching", expression: "attentive" };
  }
  if (!reply.text) return { state: "thinking", expression: "attentive" };
  return { state: "idle", expression: "attentive" };
}

/** A short reaction when a reply settles, before the avatar comes to rest. */
function reaction(status: Reply["status"]): { mood: Mood; seconds: number } | null {
  if (status === "done") return { mood: { state: "wink", expression: "neutral" }, seconds: 1.6 };
  // The "!" crosses the avatar and comes back, then the face is sad.
  if (status === "error") return { mood: { state: "alert", expression: "sad" }, seconds: 2 };
  return null;
}

/** The latest reply's mood: working, then a reaction, then settled. */
export function useReplyMood(reply: Reply): Mood {
  const working = reply.status === "streaming";
  const [reacting, setReacting] = useState<Mood | null>(null);

  useEffect(() => {
    if (working) return;
    const next = reaction(reply.status);
    if (!next) return;
    setReacting(next.mood);
    const timer = window.setTimeout(() => setReacting(null), next.seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [working, reply.status]);

  if (working) return workingMood(reply);
  return reacting ?? settledMood(reply.status);
}
