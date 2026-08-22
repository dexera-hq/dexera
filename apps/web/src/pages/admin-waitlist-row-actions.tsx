import { Check, RefreshCw, ShieldBan, ShieldCheck, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { m } from "@/lib/i18n";

import type { AdminAction, WaitlistRow } from "./admin-types";

export function AdminWaitlistRowActions({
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
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => action(row.id, `/admin/waitlist/${row.id}/invite`, { role: "member" })}
          >
            <Check className="size-3.5" /> {m.common_member()}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => action(row.id, `/admin/waitlist/${row.id}/invite`, { role: "tester" })}
          >
            {m.common_tester()}
          </Button>
        </>
      ) : null}
      {row.status === "invited" && invitationId ? (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => action(row.id, `/admin/invitations/${invitationId}/resend`)}
          >
            <RefreshCw className="size-3.5" /> {m.admin_resend()}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => action(row.id, `/admin/invitations/${invitationId}/revoke`)}
          >
            {m.admin_revoke()}
          </Button>
        </>
      ) : null}
      {row.status === "waiting" ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => action(row.id, `/admin/waitlist/${row.id}/reject`)}
        >
          <X className="size-3.5" /> {m.admin_reject()}
        </Button>
      ) : null}
      {row.status === "rejected" ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => action(row.id, `/admin/waitlist/${row.id}/reopen`)}
        >
          {m.admin_reopen()}
        </Button>
      ) : null}
      {row.user?.role !== "admin" && userId ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => changeAccess(row, userId, action)}
        >
          {row.user?.accessStatus === "active" ? (
            <ShieldBan className="size-3.5" />
          ) : (
            <ShieldCheck className="size-3.5" />
          )}
          {row.user?.accessStatus === "active" ? m.admin_pause() : m.admin_restore()}
        </Button>
      ) : null}
    </div>
  );
}

function changeAccess(row: WaitlistRow, userId: string, action: AdminAction) {
  const status = row.user?.accessStatus === "active" ? "revoked" : "active";
  if (status === "revoked" && !window.confirm(m.admin_revoke_confirm({ email: row.email }))) return;
  void action(row.id, `/admin/users/${userId}/access`, { status }, "PATCH");
}
