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
import { OverflowActions, type OverflowActionItem } from "@/components/beui/overflow-actions";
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

  const actions: OverflowActionItem[] = [...bulkActions.entries()].map(([kind, count]) => {
    const icon = bulkActionIcons[kind];
    return {
      id: kind,
      label: (
        <>
          {adminActionLabel(kind)}
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{count}</span>
        </>
      ),
      icon: <HugeiconsIcon icon={icon} />,
      disabled: selectedAreBusy,
      ariaLabel: adminActionLabel(kind),
      onClick: () => chooseBulkAction(kind),
    };
  });

  return (
    <>
      {selectedRows.length ? (
        <OverflowActions
          primaryActions={[]}
          overflowActions={actions}
          collapseOnAction
          size="md"
          openLabel={m.admin_bulk_actions()}
          closeLabel={m.admin_bulk_actions()}
        />
      ) : (
        <Button type="button" variant="outline" disabled>
          {m.admin_bulk_actions()}
        </Button>
      )}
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
