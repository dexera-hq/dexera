import {
  Check,
  Ellipsis,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldBan,
  ShieldCheck,
  Undo2,
  X,
} from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { m } from "@/lib/i18n";

import { adminActionLabel } from "./admin-action-labels";
import { AdminConfirmDialog } from "./admin-confirm-dialog";
import {
  type AdminAction,
  type AdminActionKind,
  getAvailableAdminActions,
  isDestructiveAdminAction,
  type WaitlistRow,
} from "./admin-types";

const actionIcons = {
  invite: Send,
  reject: X,
  reopen: RotateCcw,
  resend: RefreshCw,
  "revoke-invitation": Undo2,
  "pause-access": ShieldBan,
  "restore-access": ShieldCheck,
} satisfies Record<AdminActionKind, typeof Check>;

export function AdminWaitlistRowActions({
  row,
  busy,
  action,
}: {
  row: WaitlistRow;
  busy: boolean;
  action: AdminAction;
}) {
  const [pendingAction, setPendingAction] = useState<AdminActionKind | null>(null);
  const actions = getAvailableAdminActions(row);

  function selectAction(kind: AdminActionKind) {
    if (isDestructiveAdminAction(kind)) {
      setPendingAction(kind);
      return;
    }
    void action(row, kind);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={busy || actions.length === 0}
            aria-label={m.admin_open_actions({ email: row.email })}
            className="text-[var(--waitlist-icon)] hover:bg-[var(--waitlist-muted)]"
          >
            <Ellipsis className="size-[18px]" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {actions.map((kind) => {
            const Icon = actionIcons[kind];
            return (
              <DropdownMenuItem
                key={kind}
                variant={isDestructiveAdminAction(kind) ? "destructive" : "default"}
                onSelect={() => selectAction(kind)}
              >
                <Icon />
                {adminActionLabel(kind)}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {pendingAction ? (
        <AdminConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingAction(null);
          }}
          title={m.admin_confirm_title()}
          description={m.admin_confirm_single({
            action: adminActionLabel(pendingAction),
            email: row.email,
          })}
          confirmLabel={adminActionLabel(pendingAction)}
          onConfirm={() => {
            const kind = pendingAction;
            setPendingAction(null);
            void action(row, kind);
          }}
        />
      ) : null}
    </>
  );
}
