import Cancel01Icon from "@hugeicons/core-free-icons/Cancel01Icon";
import MoreHorizontalIcon from "@hugeicons/core-free-icons/MoreHorizontalIcon";
import RefreshIcon from "@hugeicons/core-free-icons/RefreshIcon";
import RotateCcwIcon from "@hugeicons/core-free-icons/RotateCcwIcon";
import SendIcon from "@hugeicons/core-free-icons/SendIcon";
import ShieldBanIcon from "@hugeicons/core-free-icons/ShieldBanIcon";
import ShieldCheckIcon from "@hugeicons/core-free-icons/ShieldCheckIcon";
import Undo02Icon from "@hugeicons/core-free-icons/Undo02Icon";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useState } from "react";

import { Button } from "@/components/beui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/beui/popover";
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
  const [menuOpen, setMenuOpen] = useState(false);
  const actions = getAvailableAdminActions(row);

  function selectAction(kind: AdminActionKind) {
    setMenuOpen(false);
    if (isDestructiveAdminAction(kind)) {
      setPendingAction(kind);
      return;
    }
    void action(row, kind);
  }

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen} side="bottom" align="end">
        <PopoverTrigger>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={busy || actions.length === 0}
            aria-label={m.admin_open_actions({ email: row.email })}
            className="text-[var(--waitlist-icon)] hover:bg-[var(--waitlist-muted)]"
          >
            <HugeiconsIcon icon={MoreHorizontalIcon} className="size-[18px]" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="min-w-52 p-2">
          <div role="menu" aria-label={m.admin_open_actions({ email: row.email })}>
            {actions.map((kind) => {
              const icon = actionIcons[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  role="menuitem"
                  onClick={() => selectAction(kind)}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted ${isDestructiveAdminAction(kind) ? "text-destructive" : ""}`}
                >
                  <HugeiconsIcon icon={icon} className="size-4" />
                  {adminActionLabel(kind)}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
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
