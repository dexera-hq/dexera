import type { AuditAction, AuditEntry } from "@dexera/api-client";
import {
  Clock01Icon,
  Delete02Icon,
  Flag03Icon,
  InboxCheckIcon,
  RotateClockwiseIcon,
  UserAdd01Icon,
  UserBlock01Icon,
  UserRemove01Icon,
  UserShield01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";

type Look = { does: string; icon: IconSvgElement; tone: "neutral" | "danger" | "success" };

/** How the log tells each action: "rex [timed out] kim". */
export const AUDIT: Record<AuditAction, Look> = {
  delete_message: { does: "deleted a message by", icon: Delete02Icon, tone: "danger" },
  time_out: { does: "timed out", icon: Clock01Icon, tone: "neutral" },
  end_time_out: { does: "ended the timeout of", icon: RotateClockwiseIcon, tone: "success" },
  remove: { does: "removed", icon: UserRemove01Icon, tone: "danger" },
  ban: { does: "banned", icon: UserBlock01Icon, tone: "danger" },
  readmit: { does: "let back in", icon: UserAdd01Icon, tone: "success" },
  make_moderator: { does: "made a moderator of", icon: UserShield01Icon, tone: "neutral" },
  unmake_moderator: { does: "removed as moderator", icon: UserShield01Icon, tone: "neutral" },
  transfer: { does: "gave the room to", icon: UserShield01Icon, tone: "neutral" },
  delete_room: { does: "deleted the room of", icon: Delete02Icon, tone: "danger" },
  suspend: { does: "suspended", icon: UserBlock01Icon, tone: "danger" },
  end_suspension: { does: "ended the suspension of", icon: RotateClockwiseIcon, tone: "success" },
  set_role: { does: "changed the role of", icon: UserShield01Icon, tone: "neutral" },
  view_report: { does: "opened a report about", icon: Flag03Icon, tone: "neutral" },
  close_report: { does: "closed a report about", icon: InboxCheckIcon, tone: "success" },
  reopen_report: { does: "reopened a report about", icon: RotateClockwiseIcon, tone: "neutral" },
};

/** One entry of the log as a sentence, apart from who did it: "timed out rex". */
export function auditSentence(entry: AuditEntry): { actor: string; does: string } {
  const actor = entry.actor ?? (entry.authority === "operator" ? "The operator" : "Dexera staff");
  const role = entry.role ? ` to ${entry.role}` : "";
  const own = entry.actor != null && entry.actor === entry.target;
  if (entry.action === "delete_room" && own) return { actor, does: "deleted their room" };
  const target = own ? "themselves" : (entry.target ?? "a deleted account");
  return { actor, does: `${AUDIT[entry.action].does} ${target}${role}` };
}
