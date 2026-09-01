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
import { Tooltip } from "@/components/beui/tooltip";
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
  invite: SendIcon,
  reject: Cancel01Icon,
  reopen: RotateCcwIcon,
  resend: RefreshIcon,
  "revoke-invitation": Undo02Icon,
  "pause-access": ShieldBanIcon,
  "restore-access": ShieldCheckIcon,
} satisfies Record<AdminActionKind, IconSvgElement>;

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
      <fieldset
        aria-label={m.admin_open_actions({ email: row.email })}
        className="m-0 flex min-w-0 items-center justify-end gap-1 border-0 p-0"
      >
        {actions.slice(0, 2).map((kind) => {
          const label = adminActionLabel(kind);
          return (
            <Tooltip key={kind} content={label} side="top">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={`${label}: ${row.email}`}
                onClick={() => selectAction(kind)}
                className={
                  isDestructiveAdminAction(kind)
                    ? "text-destructive hover:bg-destructive/5"
                    : "text-[var(--waitlist-button-text)] hover:bg-[var(--waitlist-muted)]"
                }
              >
                <HugeiconsIcon icon={actionIcons[kind]} className="size-[17px]" />
              </Button>
            </Tooltip>
          );
        })}
      </fieldset>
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
