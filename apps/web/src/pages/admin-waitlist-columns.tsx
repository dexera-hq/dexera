import { useMemo } from "react";

import { Badge } from "@/components/ui/badge";
import { intlLocale, m } from "@/lib/i18n";

import type { AdminAction, AdminColumn, Status } from "./admin-types";
import { AdminWaitlistRowActions } from "./admin-waitlist-row-actions";

export function useAdminWaitlistColumns({
  action,
  busyId,
}: {
  action: AdminAction;
  busyId: string | null;
}) {
  return useMemo<AdminColumn[]>(
    () => [
      {
        key: "email",
        header: m.common_email(),
        sortable: true,
        width: "30%",
        cell: (row) => (
          <div>
            <p className="font-medium">{row.email}</p>
            <p className="mt-1 font-mono text-[10px] text-muted-foreground">
              {new Date(row.createdAt).toLocaleDateString(intlLocale())}
            </p>
          </div>
        ),
      },
      {
        key: "status",
        header: m.common_status(),
        sortable: true,
        width: "15%",
        cell: (row) => <StatusLabel status={row.status} />,
      },
      {
        key: "access",
        header: m.common_access(),
        width: "18%",
        cell: (row) => (
          <div className="text-[12px]">
            <p>{roleLabel(row.user?.role ?? row.invitation?.role)}</p>
            <p className="mt-1 text-muted-foreground">
              {row.user?.accessStatus
                ? accessLabel(row.user.accessStatus)
                : row.invitation
                  ? m.common_invited()
                  : m.common_not_granted()}
            </p>
          </div>
        ),
      },
      {
        key: "actions",
        header: m.common_actions(),
        width: "37%",
        cell: (row) => (
          <AdminWaitlistRowActions row={row} busy={busyId === row.id} action={action} />
        ),
      },
    ],
    [action, busyId],
  );
}

function StatusLabel({ status }: { status: Status }) {
  const variants: Record<Status, "default" | "secondary" | "destructive" | "outline"> = {
    waiting: "outline",
    invited: "secondary",
    accepted: "default",
    rejected: "destructive",
  };
  return (
    <Badge variant={variants[status]} className="font-mono text-[9px] tracking-[0.08em]">
      {statusLabel(status).toUpperCase()}
    </Badge>
  );
}

function statusLabel(status: Status) {
  return {
    waiting: m.admin_waiting(),
    invited: m.common_invited(),
    accepted: m.admin_accepted(),
    rejected: m.admin_rejected(),
  }[status];
}

function roleLabel(role: "admin" | "member" | "tester" | undefined) {
  if (!role) return "—";
  return { admin: m.common_admin(), member: m.common_member(), tester: m.common_tester() }[role];
}

function accessLabel(status: "active" | "revoked") {
  return status === "active" ? m.common_active() : m.common_revoked();
}
