"use client";

import type { ReactNode } from "react";
import { Avatar } from "@/components/arc/avatar/avatar";
import {
  NotificationCenter,
  type NotificationItem,
} from "@/components/arc/notification-center/notification-center";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { avatarSrc } from "@/lib/account";
import { marketBase } from "@/lib/market-format";
import { shortAge } from "@/lib/time";
import { type Placement, useAlerts } from "./alerts-provider";
import {
  delistingDetail,
  delistingTitle,
  mentionTitle,
  notificationDetail,
  notificationTitle,
} from "./format";
import { useNow } from "./use-now";

/**
 * Every alert that triggered and every chat mention, of the kinds the person receives, newest
 * first: a trigger with its market's logo, what happened and the person's message, a mention
 * with its author's picture, the room and what they wrote. In a panel beside the account that
 * its menu opens. Reading, dismissing and
 * clearing are saved for the account, so other tabs and devices agree.
 */
export function NotificationsPanel({
  placement,
  side,
  children,
}: {
  placement: Placement;
  side: "right" | "bottom";
  /** The account the panel opens beside. */
  children: ReactNode;
}) {
  const {
    notifications,
    notificationsLoaded,
    problem,
    instrument,
    markRead,
    dismiss,
    markAllRead,
    clearRead,
    openPanel,
    setOpenPanel,
  } = useAlerts();
  const now = useNow();
  const items: NotificationItem[] = notifications.map((notification) => {
    const base = {
      id: String(notification.id),
      time: shortAge(notification.created_at, now),
      read: notification.read,
    };
    if (notification.kind === "mention") {
      return {
        ...base,
        title: mentionTitle(notification),
        description: notification.excerpt,
        // What someone wrote, in what may be a private room.
        sensitive: true,
        icon: (
          <Avatar
            name={notification.author.name}
            size="sm"
            {...avatarSrc(notification.author.avatar)}
          />
        ),
      };
    }
    const market = instrument(notification.instrument);
    const icon = <MarketLogo base={marketBase(notification.instrument, market)} />;
    if (notification.kind === "delisting") {
      return {
        ...base,
        title: delistingTitle(notification),
        description: delistingDetail(notification, market),
        sensitive: false,
        icon,
      };
    }
    return {
      ...base,
      title: notificationTitle(notification, market),
      description: notificationDetail(notification, market),
      // The person's own message, when the alert has one.
      sensitive: notification.message != null,
      icon,
    };
  });
  return (
    <NotificationCenter
      label="Notifications"
      notifications={items}
      loading={!notificationsLoaded && problem === null}
      error={notificationsLoaded ? null : problem}
      open={openPanel?.panel === "notifications" && openPanel.placement === placement}
      onOpenChange={(open) => setOpenPanel(open ? { panel: "notifications", placement } : null)}
      onReadChange={(item, read) => markRead(Number(item.id), read)}
      onDismiss={(item) => dismiss(Number(item.id))}
      onMarkAllRead={markAllRead}
      onClearRead={clearRead}
      side={side}
      align="end"
      emptyDescription="Triggered alerts, delisted markets and mentions will appear here."
      anchor={children}
    />
  );
}
