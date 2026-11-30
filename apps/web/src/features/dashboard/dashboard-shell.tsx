"use client";

import type { Account as AccountRecord } from "@dexera/api-client";
import { Menu01Icon, SidebarLeftIcon } from "@hugeicons/core-free-icons";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";
import { Drawer, DrawerContent, DrawerTrigger } from "@/components/arc/drawer/drawer";
import {
  ResizablePanel,
  type ResizablePanelsHandle,
} from "@/components/arc/resizable-panels/resizable-panels";
import { ScrollArea } from "@/components/arc/scroll-area/scroll-area";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { UserMenu, type UserMenuItem } from "@/components/arc/user-menu/user-menu";
import { Icon } from "@/components/icon/icon";
import { Panes, paneProps } from "@/components/panes/panes";
import { HookSidebar } from "@/components/rare/hook-sidebar/hook-sidebar";
import { Wordmark } from "@/components/wordmark/wordmark";
import { accountPortrait } from "@/lib/account";
import { isWithin, ROUTES } from "@/lib/routes";
import { signOut } from "@/lib/sign-out";
import { type PaneState, startingPane } from "@/lib/ui-preferences";
import styles from "./dashboard.module.css";
import { NAV_ITEMS } from "./nav";

/** The least a section gets beside the sidebar: the terminal's chart and tools, and their divider. */
const SECTION_MIN = 641;

type Props = {
  /** The signed-in account; the layout redirects signed-out visitors to sign in. */
  account: AccountRecord;
  /** From the preference cookie, so the first render matches the browser. */
  initialSidebar: PaneState;
  /**
   * Wraps the account in the sidebar and in the phone top bar, for panels its menu opens beside
   * it, such as notifications.
   */
  wrapAccount?: (account: ReactNode, placement: "sidebar" | "topbar") => ReactNode;
  /** More entries in the account menu, above Sign out. */
  menuItems?: UserMenuItem[];
  children: ReactNode;
};

/**
 * The dashboard frame: a sidebar that resizes and collapses to a rail on wide screens, a top bar with a navigation
 * drawer on phones, and the active section beside or below it.
 */
export function DashboardShell({
  account,
  initialSidebar,
  wrapAccount = (account) => account,
  menuItems,
  children,
}: Props) {
  const [start] = useState(() => startingPane("sidebar", initialSidebar));
  const [collapsed, setCollapsed] = useState(start.collapsed);
  const panes = useRef<ResizablePanelsHandle>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className={styles.shell} data-collapsed={collapsed}>
      <header className={styles.topbar}>
        <Wordmark href={ROUTES.dashboard} />
        <div className={styles.topbarActions}>
          {wrapAccount(<Account account={account} collapsed items={menuItems} />, "topbar")}
          <Drawer open={menuOpen} onOpenChange={setMenuOpen}>
            <DrawerTrigger asChild>
              <button type="button" className={styles.iconButton} aria-label="Open navigation">
                <Icon icon={Menu01Icon} size={20} />
              </button>
            </DrawerTrigger>
            <DrawerContent side="left" title="Dashboard" className={styles.drawer}>
              <Navigation collapsed={false} onNavigate={() => setMenuOpen(false)} />
            </DrawerContent>
          </Drawer>
        </div>
      </header>

      <Panes
        ref={panes}
        label="Dashboard layout"
        className={styles.panes}
        onCollapsedChange={(_, next) => setCollapsed(next)}
      >
        <ResizablePanel
          {...paneProps("sidebar", start)}
          label="Sidebar"
          keepContent
          className={styles.sidebarPane}
        >
          <aside className={styles.sidebar} aria-label="Dashboard">
            <div className={styles.sidebarTop}>
              {!collapsed && <Wordmark href={ROUTES.dashboard} />}
              <Tooltip content={collapsed ? "Expand sidebar" : "Collapse sidebar"} side="bottom">
                <button
                  type="button"
                  className={styles.iconButton}
                  aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                  aria-expanded={!collapsed}
                  onClick={() => panes.current?.toggle("sidebar")}
                >
                  <Icon icon={SidebarLeftIcon} size={18} />
                </button>
              </Tooltip>
            </div>
            <Navigation collapsed={collapsed} />
            <div className={styles.sidebarFoot}>
              {wrapAccount(
                <Account account={account} collapsed={collapsed} items={menuItems} />,
                "sidebar",
              )}
            </div>
          </aside>
        </ResizablePanel>
        <ResizablePanel id="section" label="Section" defaultSize={1000} minSize={SECTION_MIN}>
          {/* The page scrolls in Arc's scroll area with the thin overlay bar; on a phone the document does. */}
          <ScrollArea
            className={styles.content}
            viewportClassName={styles.contentViewport}
            orientation="both"
            fade={0}
            focusable={false}
          >
            {children}
          </ScrollArea>
        </ResizablePanel>
      </Panes>
    </div>
  );
}

/** Index of the section the path is in, or -1; a section's sub-pages count as the section. */
function activeSection(pathname: string): number {
  return NAV_ITEMS.findIndex((item) => isWithin(pathname, item.href));
}

function Navigation({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = activeSection(pathname);
  if (!collapsed) {
    return (
      <HookSidebar
        className={styles.nav}
        label="Sections"
        activeIndex={active}
        onNavigate={onNavigate}
        items={NAV_ITEMS.map((item) => ({
          href: item.href,
          label: item.label,
          icon: <Icon icon={item.icon} size={18} />,
        }))}
      />
    );
  }
  // Collapsed, the sidebar is a column of icons with tooltips; the rail needs labels to hook.
  return (
    <nav aria-label="Sections" className={styles.nav}>
      <ul className={styles.navList}>
        {NAV_ITEMS.map((item, index) => (
          <li key={item.href}>
            <Tooltip content={item.label} side="bottom">
              <Link
                href={item.href}
                className={styles.navLink}
                aria-current={index === active ? "page" : undefined}
                onClick={onNavigate}
              >
                <Icon icon={item.icon} size={18} />
                <span className={styles.srOnly}>{item.label}</span>
              </Link>
            </Tooltip>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Account({
  account,
  collapsed,
  items,
}: {
  account: AccountRecord;
  collapsed: boolean;
  items: UserMenuItem[] | undefined;
}) {
  const router = useRouter();
  return (
    <UserMenu
      user={{ ...accountPortrait(account), email: account.email }}
      showName={!collapsed}
      showTheme={false}
      align="start"
      {...(items ? { items } : {})}
      onSignOut={async () => {
        if (await signOut()) router.replace(ROUTES.login);
      }}
    />
  );
}
