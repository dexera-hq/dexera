import type { AuditEntry, PlatformRole, Report, ReportReason } from "@dexera/api-client";

/** Why something is reported, in the order the form offers them. */
export const REASONS: readonly { value: ReportReason; label: string }[] = [
  { value: "spam", label: "Spam" },
  { value: "scam", label: "Scam or fraud" },
  { value: "harassment", label: "Harassment or bullying" },
  { value: "hate", label: "Hate" },
  { value: "sexual", label: "Sexual content" },
  { value: "violence", label: "Violence or threats" },
  { value: "illegal", label: "Something illegal" },
  { value: "impersonation", label: "Pretending to be someone else" },
  { value: "other", label: "Something else" },
];

export const reasonLabel = (reason: ReportReason) =>
  REASONS.find(({ value }) => value === reason)?.label ?? "Something else";

/** How long a timeout lasts, in minutes. */
export const TIME_OUTS = [
  { value: "5", label: "5 minutes" },
  { value: "60", label: "1 hour" },
  { value: "1440", label: "1 day" },
  { value: "10080", label: "1 week" },
  { value: "40320", label: "4 weeks" },
] as const;

/** How long a suspension lasts, in days; none without an end. */
export const SUSPENSIONS = [
  { value: "1", label: "1 day" },
  { value: "7", label: "1 week" },
  { value: "30", label: "30 days" },
  { value: "365", label: "1 year" },
  { value: "none", label: "No end" },
] as const;

export const ROLE_NAMES: Record<PlatformRole, string> = {
  member: "Member",
  moderator: "Moderator",
  admin: "Admin",
};

const DONE: Record<AuditEntry["action"], string> = {
  delete_message: "deleted a message by",
  time_out: "timed out",
  end_time_out: "ended the timeout of",
  remove: "removed",
  ban: "banned",
  readmit: "let back in",
  make_moderator: "made a moderator of",
  unmake_moderator: "removed as moderator",
  transfer: "gave the room to",
  delete_room: "deleted the room of",
  suspend: "suspended",
  end_suspension: "ended the suspension of",
  set_role: "changed the role of",
  view_report: "opened a report about",
  close_report: "closed a report about",
  reopen_report: "reopened a report about",
};

/** One entry of the log as a sentence, apart from who did it: "timed out rex". */
export function auditSentence(entry: AuditEntry): { actor: string; does: string } {
  const actor = entry.actor ?? (entry.authority === "operator" ? "The operator" : "Dexera staff");
  const role = entry.action === "set_role" && entry.role ? ` to ${entry.role}` : "";
  const own = entry.actor != null && entry.actor === entry.target;
  if (entry.action === "delete_room" && own) return { actor, does: "deleted their room" };
  const target = own ? "themselves" : (entry.target ?? "a deleted account");
  return { actor, does: `${DONE[entry.action]} ${target}${role}` };
}

/** What a report is about, as its title. */
export function reportTitle(report: Report): string {
  const room = report.room ? ` in ${report.room}` : "";
  if (report.kind === "message") return `A message by ${report.person}${room}`;
  if (report.kind === "person") return `${report.person}${room}`;
  return `The room ${report.room ?? ""}, owned by ${report.person}`;
}
