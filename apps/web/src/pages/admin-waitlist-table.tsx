import { Check, RefreshCw, ShieldBan, ShieldCheck, X } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/motion/button";
import { Table, type TableColumn } from "@/components/motion/table";

import type { AdminAction, Status, WaitlistRow } from "./admin-types";

export function AdminWaitlistTable({
  rows,
  loading,
  busyId,
  nextCursor,
  loadMore,
  action,
}: {
  rows: WaitlistRow[];
  loading: boolean;
  busyId: string | null;
  nextCursor: string | null;
  loadMore: (cursor: string) => Promise<void>;
  action: AdminAction;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const columns = useMemo<TableColumn<WaitlistRow>[]>(
    () => [
      {
        key: "email",
        header: "Email",
        sortable: true,
        width: "30%",
        cell: (row) => (
          <div>
            <p className="font-medium">{row.email}</p>
            <p className="mt-1 font-mono text-[10px] text-muted-foreground">
              {new Date(row.createdAt).toLocaleDateString()}
            </p>
          </div>
        ),
      },
      {
        key: "status",
        header: "Status",
        sortable: true,
        width: "15%",
        cell: (row) => <StatusLabel status={row.status} />,
      },
      {
        key: "access",
        header: "Access",
        width: "18%",
        cell: (row) => (
          <div className="text-[12px]">
            <p className="capitalize">{row.user?.role ?? row.invitation?.role ?? "—"}</p>
            <p className="mt-1 text-muted-foreground">
              {row.user?.accessStatus ?? (row.invitation ? "invited" : "not granted")}
            </p>
          </div>
        ),
      },
      {
        key: "actions",
        header: "Actions",
        width: "37%",
        cell: (row) => <RowActions row={row} busy={busyId === row.id} action={action} />,
      },
    ],
    [action, busyId],
  );

  return (
    <section className="mt-4 overflow-hidden bg-white">
      {selectedIds.length ? (
        <p className="border-x border-t border-[#d8d8d2] px-4 py-3 font-mono text-[10px] tracking-[0.08em] text-[#6d6d67]">
          {selectedIds.length} SELECTED
        </p>
      ) : null}
      <Table
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        selectable
        selectedRowIds={selectedIds}
        onSelectionChange={setSelectedIds}
        height={Math.min(620, Math.max(360, window.innerHeight - 365))}
        rowHeight={72}
        loading={loading}
        emptyState="No waitlist entries match this view."
        {...(nextCursor ? { onEndReached: () => void loadMore(nextCursor) } : {})}
        className="rounded-none border-[#d8d8d2]"
      />
    </section>
  );
}

function RowActions({
  row,
  busy,
  action,
}: {
  row: WaitlistRow;
  busy: boolean;
  action: AdminAction;
}) {
  const invitationId = row.invitation?.id;
  const userId = row.user?.id;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {row.status === "waiting" || row.status === "rejected" ? (
        <>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => action(row.id, `/admin/waitlist/${row.id}/invite`, { role: "member" })}
            className="rounded-none"
          >
            <Check className="size-3.5" /> Member
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => action(row.id, `/admin/waitlist/${row.id}/invite`, { role: "tester" })}
            className="rounded-none"
          >
            Tester
          </Button>
        </>
      ) : null}
      {row.status === "invited" && invitationId ? (
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => action(row.id, `/admin/invitations/${invitationId}/resend`)}
            className="rounded-none"
          >
            <RefreshCw className="size-3.5" /> Resend
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => action(row.id, `/admin/invitations/${invitationId}/revoke`)}
            className="rounded-none"
          >
            Revoke
          </Button>
        </>
      ) : null}
      {row.status === "waiting" ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => action(row.id, `/admin/waitlist/${row.id}/reject`)}
          className="rounded-none"
        >
          <X className="size-3.5" /> Reject
        </Button>
      ) : null}
      {row.status === "rejected" ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => action(row.id, `/admin/waitlist/${row.id}/reopen`)}
          className="rounded-none"
        >
          Reopen
        </Button>
      ) : null}
      {row.user?.role !== "admin" && userId ? (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => changeAccess(row, userId, action)}
          className="rounded-none"
        >
          {row.user?.accessStatus === "active" ? (
            <ShieldBan className="size-3.5" />
          ) : (
            <ShieldCheck className="size-3.5" />
          )}
          {row.user?.accessStatus === "active" ? "Pause" : "Restore"}
        </Button>
      ) : null}
    </div>
  );
}

function changeAccess(row: WaitlistRow, userId: string, action: AdminAction) {
  const status = row.user?.accessStatus === "active" ? "revoked" : "active";
  if (status === "revoked" && !window.confirm(`Revoke access for ${row.email}?`)) return;
  void action(row.id, `/admin/users/${userId}/access`, { status }, "PATCH");
}

function StatusLabel({ status }: { status: Status }) {
  const styles: Record<Status, string> = {
    waiting: "bg-amber-50 text-amber-800",
    invited: "bg-blue-50 text-blue-800",
    accepted: "bg-emerald-50 text-emerald-800",
    rejected: "bg-neutral-100 text-neutral-600",
  };
  return (
    <span className={`px-2 py-1 font-mono text-[9px] tracking-[0.08em] ${styles[status]}`}>
      {status.toUpperCase()}
    </span>
  );
}
