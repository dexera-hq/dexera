import {
  ChevronDown,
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
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { m } from "@/lib/i18n";

import { adminActionLabel } from "./admin-action-labels";
import { AdminConfirmDialog } from "./admin-confirm-dialog";
import {
  type AdminActionKind,
  type AdminBulkAction,
  getAdminActionRequest,
  isDestructiveAdminAction,
  type WaitlistRow,
} from "./admin-types";

const bulkActionIcons = {
  invite: Send,
  reject: X,
  reopen: RotateCcw,
  resend: RefreshCw,
  "revoke-invitation": Undo2,
  "pause-access": ShieldBan,
  "restore-access": ShieldCheck,
} satisfies Record<AdminActionKind, typeof Send>;

export function AdminBulkActionsMenu({
  selectedRows,
  bulkAction,
  busyIds,
}: {
  selectedRows: WaitlistRow[];
  bulkAction: AdminBulkAction;
  busyIds: Set<string>;
}) {
  const [pendingAction, setPendingAction] = useState<AdminActionKind | null>(null);
  const bulkActions = bulkActionCounts(selectedRows);
  const selectedAreBusy = selectedRows.some((row) => busyIds.has(row.id));
  const pendingCount = pendingAction ? (bulkActions.get(pendingAction) ?? 0) : 0;

  function chooseBulkAction(kind: AdminActionKind) {
    if (isDestructiveAdminAction(kind)) setPendingAction(kind);
    else void bulkAction(selectedRows, kind);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            disabled={selectedRows.length === 0 || selectedAreBusy}
            className="h-[38px] rounded-[6px] border-[var(--waitlist-input-border)] px-[13px] text-[var(--waitlist-button-text)] shadow-xs"
          >
            <ChevronDown className="text-[var(--waitlist-button-icon)]" />
            {m.admin_bulk_actions()}
            {selectedRows.length ? (
              <span className="sr-only">{m.common_selected({ count: selectedRows.length })}</span>
            ) : null}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {[...bulkActions.entries()].map(([kind, count]) => {
            const Icon = bulkActionIcons[kind];
            return (
              <DropdownMenuItem
                key={kind}
                variant={isDestructiveAdminAction(kind) ? "destructive" : "default"}
                onSelect={() => chooseBulkAction(kind)}
              >
                <Icon />
                {adminActionLabel(kind)}
                <DropdownMenuShortcut>{count}</DropdownMenuShortcut>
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
          description={m.admin_confirm_bulk({
            action: adminActionLabel(pendingAction),
            count: pendingCount,
          })}
          confirmLabel={adminActionLabel(pendingAction)}
          onConfirm={() => {
            const kind = pendingAction;
            setPendingAction(null);
            void bulkAction(selectedRows, kind);
          }}
        />
      ) : null}
    </>
  );
}

function bulkActionCounts(rows: WaitlistRow[]) {
  const actions = new Map<AdminActionKind, number>();
  for (const kind of Object.keys(bulkActionIcons) as AdminActionKind[]) {
    const count = rows.filter((row) => getAdminActionRequest(row, kind)).length;
    if (count) actions.set(kind, count);
  }
  return actions;
}
