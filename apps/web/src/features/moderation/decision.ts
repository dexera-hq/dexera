import type { Report } from "@dexera/api-client";
import { suspensionStop } from "../../components/moderation/standing";

/** What a report is about, as its title. */
export function reportTitle(report: Report): string {
  const room = report.room ? ` in ${report.room}` : "";
  if (report.kind === "message") return `A message by ${report.person}${room}`;
  if (report.kind === "person") return `${report.person}${room}`;
  return `The room ${report.room ?? ""}, owned by ${report.person}`;
}

/** What staff found. Only what breaks the rules leads to a decision; the rest closes the report. */
export type Finding = "nothing" | "broken" | "handled";

/** What is done about something that breaks the rules. */
export type Decision = {
  /** The message, or the room, is deleted. */
  gone: boolean;
  /** Where its author ends up on the suspension dial. */
  stop: number;
};

type May = { deletable: boolean; suspendable: boolean };

/** A choice, less what can no longer be done. */
export const decisionOf = ({ gone, stop }: Decision, may: May): Decision => ({
  gone: gone && may.deletable,
  stop: may.suspendable ? stop : 0,
});

export type Question = "thing" | "author" | "review";

/** What is to be asked, in order. */
export const questions = (may: May): Question[] => [
  ...(may.deletable ? (["thing"] as const) : []),
  ...(may.suspendable ? (["author"] as const) : []),
  "review",
];

/** Whether it does anything beyond closing the report. */
export const acts = ({ gone, stop }: Decision) => gone || stop > 0;

export type Line = { about: "thing" | "author"; text: string };

/** Everything a decision does, a line each. */
export function receipt(
  { gone, stop: at }: Decision,
  report: Pick<Report, "kind" | "person" | "room">,
): Line[] {
  const stop = suspensionStop(at);
  const lines: Line[] = [];
  if (gone)
    lines.push({
      about: "thing",
      text: `Delete ${report.kind === "room" ? (report.room ?? "the room") : "the message"}`,
    });
  if (at > 0)
    lines.push({
      about: "author",
      text: `Suspend ${report.person} ${
        stop.days === undefined ? "without an end" : `for ${stop.name}`
      }`,
    });
  return lines;
}
