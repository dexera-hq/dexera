import type { Locale } from "@dexera/localization";
import type { Dispatch, SetStateAction } from "react";

export type Status = "waiting" | "invited" | "accepted" | "rejected";
export type StatusFilter = "all" | Status;
export type SortState = { key: "createdAt"; direction: "asc" | "desc" };

export type WaitlistRow = {
  id: string;
  email: string;
  status: Status;
  locale: Locale;
  createdAt: string;
  invitation: null | {
    id: string;
    role: "member";
    expiresAt: string;
    usedAt: string | null;
    revokedAt: string | null;
    locale: Locale;
  };
  user: null | {
    id: string;
    email: string;
    role: "admin" | "member";
    accessStatus: "active" | "revoked";
    locale: Locale;
  };
};

export type WaitlistResponse = {
  items: WaitlistRow[];
  counts: Partial<Record<Status, number>>;
  nextCursor: string | null;
};

export const adminActionKinds = [
  "invite",
  "reject",
  "reopen",
  "resend",
  "revoke-invitation",
  "pause-access",
  "restore-access",
] as const;

export type AdminActionKind = (typeof adminActionKinds)[number];

export type AdminActionRequest = {
  path: string;
  method?: "POST" | "PATCH";
  body?: unknown;
};

export type AdminAction = (row: WaitlistRow, kind: AdminActionKind) => Promise<void>;
export type AdminBulkAction = (rows: WaitlistRow[], kind: AdminActionKind) => Promise<void>;
export type SelectionSetter = Dispatch<SetStateAction<string[]>>;

export const primaryStatuses: Array<StatusFilter> = ["all", "waiting", "invited", "accepted"];
export const allStatuses: Array<StatusFilter> = [...primaryStatuses, "rejected"];

export function getAdminActionRequest(
  row: WaitlistRow,
  kind: AdminActionKind,
): AdminActionRequest | null {
  if (kind === "invite" && (row.status === "waiting" || row.status === "rejected")) {
    return { path: `/admin/waitlist/${row.id}/invite` };
  }
  if (kind === "reject" && row.status === "waiting") {
    return { path: `/admin/waitlist/${row.id}/reject` };
  }
  if (kind === "reopen" && row.status === "rejected") {
    return { path: `/admin/waitlist/${row.id}/reopen` };
  }
  if (kind === "resend" && row.status === "invited" && row.invitation?.id) {
    return { path: `/admin/invitations/${row.invitation.id}/resend` };
  }
  if (kind === "revoke-invitation" && row.status === "invited" && row.invitation?.id) {
    return { path: `/admin/invitations/${row.invitation.id}/revoke` };
  }
  if (
    kind === "pause-access" &&
    row.status === "accepted" &&
    row.user?.role !== "admin" &&
    row.user?.accessStatus === "active"
  ) {
    return {
      path: `/admin/users/${row.user.id}/access`,
      method: "PATCH",
      body: { status: "revoked" },
    };
  }
  if (
    kind === "restore-access" &&
    row.status === "accepted" &&
    row.user?.role !== "admin" &&
    row.user?.accessStatus === "revoked"
  ) {
    return {
      path: `/admin/users/${row.user.id}/access`,
      method: "PATCH",
      body: { status: "active" },
    };
  }
  return null;
}

export function getAvailableAdminActions(row: WaitlistRow) {
  return adminActionKinds.filter((kind) => getAdminActionRequest(row, kind));
}

export function isDestructiveAdminAction(kind: AdminActionKind) {
  return kind === "reject" || kind === "revoke-invitation" || kind === "pause-access";
}
