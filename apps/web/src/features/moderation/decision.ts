import type { Report } from "@dexera/api-client";
import { SUSPENSION_STOPS } from "../../components/moderation/standing";

/** What is decided about a report. */
export type Decision = {
  /** The message, or the room, is deleted. */
  gone: boolean;
  /** Where its author ends up on the suspension dial. */
  stop: number;
  /** Closed as dealt with though nothing is done here. */
  resolved: boolean;
};

/** A choice, less what can no longer be done: the message went, or its author was suspended. */
export function decisionOf(
  choice: Decision,
  may: { deletable: boolean; suspendable: boolean },
): Decision {
  return {
    gone: choice.gone && may.deletable,
    stop: may.suspendable ? choice.stop : 0,
    resolved: choice.resolved,
  };
}

/** Whether it does anything beyond closing the report. */
export const chosen = ({ gone, stop }: Decision) => gone || stop > 0;

/** A decision as one sentence. */
export function sentence(decision: Decision, report: Pick<Report, "kind" | "person" | "room">) {
  const { name, days } = SUSPENSION_STOPS[decision.stop] ?? {};
  if (!chosen(decision))
    return decision.resolved
      ? "Closes as dealt with. It can be reopened for 90 days."
      : "Closes with nothing done. It can be reopened for 90 days.";
  const parts = [
    decision.stop > 0 &&
      (days === undefined
        ? `${report.person} is suspended from chat without an end`
        : `${report.person} is suspended from chat for ${name}`),
    decision.gone &&
      (report.kind === "room"
        ? `${report.room ?? "the room"} is deleted with every message in it, which can't be undone`
        : "the message is deleted for everyone, which can't be undone"),
  ].filter((part) => typeof part === "string");
  const text = parts.join(", and ");
  // A username keeps its own case.
  const start = decision.stop > 0 ? text : `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  return `${start}. The report closes as resolved.`;
}
