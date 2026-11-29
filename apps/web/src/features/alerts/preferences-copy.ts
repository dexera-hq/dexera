import type { NotificationKind } from "@dexera/api-client";
import type { Controls } from "@/lib/ui-preferences";

export type SetControls = (update: (current: Controls) => Controls) => void;

/** How the control center and the settings page name each kind of notification. */
export const KIND_COPY: Record<NotificationKind, { label: string; only: string; detail: string }> =
  {
    alert: { label: "Alerts", only: "Alerts only", detail: "When an alert you set triggers" },
    mention: {
      label: "Chat mentions",
      only: "Mentions only",
      detail: "When someone mentions you in a room",
    },
    delisting: {
      label: "Delisted markets",
      only: "Delistings only",
      detail: "When an alert's market is delisted",
    },
  };
