import type { Report } from "@dexera/api-client";
import { SUSPENSION_STOPS } from "../../components/moderation/standing";

/** What staff found, the first question of a decision. */
export type Finding = "nothing" | "broken" | "handled";

/** What is decided about a report. */
export type Decision = {
  finding: Finding;
  /** The message, or the room, is deleted. */
  gone: boolean;
  /** Where its author ends up on the suspension dial. */
  stop: number;
};

type May = { deletable: boolean; suspendable: boolean };

/** A choice, less what does not follow from the finding or can no longer be done. */
export function decisionOf(choice: Decision, may: May): Decision {
  const broken = choice.finding === "broken";
  return {
    finding: choice.finding,
    gone: broken && choice.gone && may.deletable,
    stop: broken && may.suspendable ? choice.stop : 0,
  };
}

export type Question = "thing" | "author" | "review";

/** What is still to be asked after a finding, in order. */
export function questions(finding: Finding, may: May): Question[] {
  if (finding !== "broken") return ["review"];
  return [
    ...(may.deletable ? (["thing"] as const) : []),
    ...(may.suspendable ? (["author"] as const) : []),
    "review",
  ];
}

/** Whether it does anything beyond closing the report. */
export const acts = ({ gone, stop }: Decision) => gone || stop > 0;

export type Line = { about: "thing" | "author" | "report"; text: string; does: boolean };

/** Everything a decision does, a line each. */
export function receipt(
  decision: Decision,
  report: Pick<Report, "kind" | "person" | "room">,
): Line[] {
  const stop = SUSPENSION_STOPS[decision.stop];
  const lines: Line[] = [];
  if (decision.finding === "broken") {
    const thing = report.kind === "room" ? (report.room ?? "The room") : "The message";
    if (report.kind !== "person")
      lines.push({
        about: "thing",
        text: decision.gone ? `${thing} is deleted for everyone` : `${thing} stays`,
        does: decision.gone,
      });
    lines.push({
      about: "author",
      text:
        decision.stop === 0 || !stop
          ? `${report.person} keeps taking part`
          : stop.days === undefined
            ? `${report.person} is suspended from chat without an end`
            : `${report.person} is suspended from chat for ${stop.name}`,
      does: decision.stop > 0,
    });
  }
  lines.push({
    about: "report",
    text:
      decision.finding === "nothing" ? "The report is dismissed" : "The report closes as resolved",
    does: true,
  });
  return lines;
}
