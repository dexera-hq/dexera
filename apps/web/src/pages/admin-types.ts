import type {
  AccessStatus,
  AdminWaitlistRow,
  AdminWaitlistSortField,
  SortDirection,
  WaitlistStatus,
} from "@dexera/contracts";
import type { Dispatch, SetStateAction } from "react";

export type Status = WaitlistStatus;
export type StatusFilter = "all" | Status;
export type SortState = { key: AdminWaitlistSortField; direction: SortDirection };

export type WaitlistRow = Pick<
  AdminWaitlistRow,
  | "id"
  | "email"
  | "status"
  | "source"
  | "accessState"
  | "locale"
  | "createdAt"
  | "invitation"
  | "user"
>;
export type WaitlistResponse = {
  items: WaitlistRow[];
  counts: Partial<Record<Status, number>>;
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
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

export type AdminActionRequest =
  | { operation: "invite" | "reject" | "reopen"; id: string }
  | { operation: "resend" | "revoke-invitation"; id: string }
  | { operation: "update-access"; id: string; status: AccessStatus };

export type AdminAction = (row: WaitlistRow, kind: AdminActionKind) => Promise<void>;
export type AdminBulkAction = (rows: WaitlistRow[], kind: AdminActionKind) => Promise<void>;
export type SelectionSetter = Dispatch<SetStateAction<string[]>>;

export const primaryStatuses: Array<StatusFilter> = [
  "all",
  "waiting",
  "invited",
  "accepted",
  "rejected",
];
export const allStatuses: Array<StatusFilter> = primaryStatuses;

export function parseStatusFilter(value: string) {
  return allStatuses.find((status) => status === value) ?? null;
}

export function getAdminActionRequest(
  row: WaitlistRow,
  kind: AdminActionKind,
): AdminActionRequest | null {
  if (kind === "invite" && (row.status === "waiting" || row.status === "rejected")) {
    return { operation: "invite", id: row.id };
  }
  if (kind === "reject" && row.status === "waiting") {
    return { operation: "reject", id: row.id };
  }
  if (kind === "reopen" && row.status === "rejected") {
    return { operation: "reopen", id: row.id };
  }
  if (kind === "resend" && row.status === "invited" && row.invitation?.id) {
    return { operation: "resend", id: row.invitation.id };
  }
  if (kind === "revoke-invitation" && row.status === "invited" && row.invitation?.id) {
    return { operation: "revoke-invitation", id: row.invitation.id };
  }
  if (
    kind === "pause-access" &&
    row.status === "accepted" &&
    row.user?.role !== "admin" &&
    row.user?.accessStatus === "active"
  ) {
    return { operation: "update-access", id: row.user.id, status: "revoked" };
  }
  if (
    kind === "restore-access" &&
    row.status === "accepted" &&
    row.user?.role !== "admin" &&
    row.user?.accessStatus === "revoked"
  ) {
    return { operation: "update-access", id: row.user.id, status: "active" };
  }
  return null;
}

export function getAvailableAdminActions(row: WaitlistRow) {
  return adminActionKinds.filter((kind) => getAdminActionRequest(row, kind));
}

export function isDestructiveAdminAction(kind: AdminActionKind) {
  return kind === "reject" || kind === "revoke-invitation" || kind === "pause-access";
}
