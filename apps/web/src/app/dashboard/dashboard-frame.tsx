"use client";

import type { Account } from "@dexera/api-client";
import { BellIcon, Settings01Icon, SlidersHorizontalIcon } from "@hugeicons/core-free-icons";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Icon } from "@/components/icon/icon";
import { LoadingProvider } from "@/components/loading/loading-provider";
import { AccountPanels } from "@/features/alerts/account-panels";
import { AlertsProvider, useAlerts } from "@/features/alerts/alerts-provider";
import { DashboardShell } from "@/features/dashboard/dashboard-shell";
import type { Controls } from "@/lib/controls";
import type { PaneState } from "@/lib/panes";
import { ROUTES } from "@/lib/routes";
import { matchesMedia, PHONE_LAYOUT } from "@/lib/use-media";

/** Local development's wallet. A production build has none of it. */
const DemoWallet =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("@/features/wallets/demo/demo-wallet"), { ssr: false })
    : null;

type Props = {
  account: Account;
  initialSidebar: PaneState;
  initialControls: Controls;
  children: ReactNode;
};

/**
 * The dashboard shell with alerts around it: the provider keeps alerts and notifications
 * current on every section, and the account menu opens the notifications and the control
 * center beside the account, which shows the unread count on its picture (hidden, like the
 * menu's, during a Focus session).
 */
export function DashboardFrame({ initialControls, ...props }: Props) {
  return (
    <LoadingProvider>
      <AlertsProvider initialControls={initialControls}>
        <Frame {...props} />
        {DemoWallet && <DemoWallet />}
      </AlertsProvider>
    </LoadingProvider>
  );
}

function Frame({ account, initialSidebar, children }: Omit<Props, "initialControls">) {
  const { badge, focused, controls, setOpenPanel } = useAlerts();
  const router = useRouter();
  // The menu closes and focuses the account first, so the panel opens once that has settled,
  // beside the account that is shown: the sidebar's, or the phone top bar's.
  const open = (panel: "notifications" | "controls") =>
    window.setTimeout(() =>
      setOpenPanel({
        panel,
        placement: matchesMedia(PHONE_LAYOUT) ? "topbar" : "sidebar",
      }),
    );
  return (
    <DashboardShell
      account={account}
      initialSidebar={initialSidebar}
      wrapAccount={(menu, placement) => <AccountPanels placement={placement}>{menu}</AccountPanels>}
      menuItems={[
        {
          label: "Notifications",
          icon: <Icon icon={BellIcon} />,
          ...(badge > 0 ? { detail: badge > 99 ? "99+" : String(badge) } : {}),
          onSelect: () => open("notifications"),
        },
        {
          label: "Control center",
          icon: <Icon icon={SlidersHorizontalIcon} />,
          ...(focused
            ? { detail: "Focus on" }
            : controls.notifications
              ? {}
              : { detail: "Paused" }),
          onSelect: () => open("controls"),
        },
        {
          label: "Settings",
          icon: <Icon icon={Settings01Icon} />,
          onSelect: () => router.push(ROUTES.settings),
        },
      ]}
    >
      {children}
    </DashboardShell>
  );
}
