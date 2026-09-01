import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon";
import RotateCcwIcon from "@hugeicons/core-free-icons/RotateCcwIcon";
import SendIcon from "@hugeicons/core-free-icons/SendIcon";
import ShieldBanIcon from "@hugeicons/core-free-icons/ShieldBanIcon";
import ShieldCheckIcon from "@hugeicons/core-free-icons/ShieldCheckIcon";
import Undo02Icon from "@hugeicons/core-free-icons/Undo02Icon";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useState } from "react";

import { Button } from "@/components/beui/button";
import { FloatingToolbar } from "@/components/beui/floating-toolbar";
import { m } from "@/lib/i18n";

import { adminActionLabel } from "./admin-action-labels";
import { AdminConfirmDialog } from "./admin-confirm-dialog";
import {
  adminActionKinds,
  type AdminActionKind,
  type AdminBulkAction,
  getAdminActionRequest,
  isDestructiveAdminAction,
  type WaitlistRow,
} from "./admin-types";

const bulkActionIcons = {
  invite: SendIcon,
  reject: Cancel01Icon,
  reopen: RotateCcwIcon,
  resend: RefreshIcon,
  "revoke-invitation": Undo02Icon,
  "pause-access": ShieldBanIcon,
  "restore-access": ShieldCheckIcon,
} satisfies Record<AdminActionKind, IconSvgElement>;

export function AdminBulkActionsMenu({
  selectedRows,
  bulkAction,
  busyIds,
  clearSelection,
}: {
  selectedRows: WaitlistRow[];
  bulkAction: AdminBulkAction;
  busyIds: Set<string>;
  clearSelection: () => void;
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
      <FloatingToolbar
        open={selectedRows.length > 0}
        label={m.admin_bulk_actions()}
        className="absolute bottom-[4.75rem] left-1/2 z-30 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto rounded-xl border border-[#dfe3ea] bg-[#111827] p-2 text-white shadow-[0_16px_40px_rgba(15,23,42,0.24)]"
      >
        <>
          <span className="shrink-0 border-r border-white/15 px-2.5 text-xs font-medium">
            {m.admin_selected_count({ count: selectedRows.length })}
          </span>
          {[...bulkActions.entries()].map(([kind, count]) => (
            <Button
              key={kind}
              type="button"
              variant="ghost"
              size="sm"
              disabled={selectedAreBusy}
              aria-label={m.admin_bulk_action_label({
                action: adminActionLabel(kind),
                count,
              })}
              onClick={() => chooseBulkAction(kind)}
              className="shrink-0 text-white hover:bg-white/10 hover:text-white"
            >
              <HugeiconsIcon icon={bulkActionIcons[kind]} className="size-4" />
              {adminActionLabel(kind)}
              <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] leading-none">
                {count}
              </span>
            </Button>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={m.admin_clear_selection()}
            onClick={clearSelection}
            className="shrink-0 text-white/70 hover:bg-white/10 hover:text-white"
          >
            <HugeiconsIcon icon={Cancel01Icon} className="size-4" />
          </Button>
        </>
      </FloatingToolbar>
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
  for (const kind of adminActionKinds) {
    const count = rows.filter((row) => getAdminActionRequest(row, kind)).length;
    if (count) actions.set(kind, count);
  }
  return actions;
}
