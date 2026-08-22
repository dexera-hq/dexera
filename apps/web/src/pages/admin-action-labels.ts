import { m } from "@/lib/i18n";

import type { AdminActionKind, StatusFilter, WaitlistRow } from "./admin-types";

export function adminActionLabel(kind: AdminActionKind) {
  return {
    invite: m.admin_invite_member(),
    reject: m.admin_reject(),
    reopen: m.admin_reopen(),
    resend: m.admin_resend(),
    "revoke-invitation": m.admin_revoke_invitation(),
    "pause-access": m.admin_pause(),
    "restore-access": m.admin_restore(),
  }[kind];
}

export function statusFilterLabel(status: StatusFilter, short = false) {
  return {
    all: m.admin_all(),
    waiting: m.admin_waiting(),
    invited: m.common_invited(),
    accepted: short ? m.admin_granted() : m.admin_access_granted(),
    rejected: m.admin_rejected(),
  }[status];
}

export function waitlistStatusLabel(row: WaitlistRow) {
  if (row.status === "accepted" && row.user?.accessStatus === "revoked") {
    return m.admin_access_paused();
  }
  return statusFilterLabel(row.status);
}
