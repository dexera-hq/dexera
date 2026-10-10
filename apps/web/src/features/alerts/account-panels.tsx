"use client";

import type { ReactNode } from "react";
import { type Placement, useAlerts } from "./alerts-provider";
import { ControlCenter } from "./control-center";
import styles from "./control-center.module.css";
import { NotificationsPanel } from "./notifications-panel";

/**
 * Puts the notifications and the control center beside the account, which opens them from its
 * menu, and shows the unread count on its picture, except during a Focus session; it pops back
 * in when the session ends. In the sidebar they open to its right, in the phone top bar below
 * it.
 */
export function AccountPanels({
  placement,
  children,
}: {
  placement: Placement;
  /** The account menu. */
  children: ReactNode;
}) {
  const { badge } = useAlerts();
  const side = placement === "sidebar" ? "right" : "bottom";
  return (
    <NotificationsPanel placement={placement} side={side}>
      <ControlCenter placement={placement} side={side}>
        {children}
        {badge > 0 && (
          <span className={styles.unread} aria-hidden="true">
            {badge > 9 ? "9+" : badge}
          </span>
        )}
      </ControlCenter>
    </NotificationsPanel>
  );
}
