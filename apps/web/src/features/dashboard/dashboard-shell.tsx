"use client";

import type { Account as AccountRecord } from "@dexera/api-client";
import { Menu01Icon, SidebarLeftIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";
import { Drawer, DrawerContent, DrawerTrigger } from "@/components/arc/drawer/drawer";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { UserMenu } from "@/components/arc/user-menu/user-menu";
import { HookSidebar } from "@/components/rare/hook-sidebar/hook-sidebar";
import { Wordmark } from "@/components/wordmark/wordmark";
import { accountPortrait } from "@/lib/account";
import { isWithin, ROUTES } from "@/lib/routes";
import { signOut } from "@/lib/sign-out";
import { rememberSidebar } from "@/lib/ui-preferences";
import styles from "./dashboard.module.css";
import { NAV_ITEMS } from "./nav";

type Props = {
  /** The signed-in account; the layout redirects signed-out visitors to sign in. */
  account: AccountRecord;
  /** From the preference cookie, so the first render matches the browser. */
  initiallyCollapsed: boolean;
  children: ReactNode;
};

/**
 * The dashboard frame: a collapsible sidebar on wide screens, a top bar with a navigation
 * drawer on phones, and the active section beside or below it.
 */
export function DashboardShell({ account, initiallyCollapsed, children }: Props) {
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  const [menuOpen, setMenuOpen] = useState(false);

  const toggle = () => {
    setCollapsed((current) => {
      rememberSidebar(!current);
      return !current;
    });
  };

  return (
    <div className={styles.shell} data-collapsed={collapsed}>
      <aside className={styles.sidebar} aria-label="Dashboard">
        <div className={styles.sidebarTop}>
          {!collapsed && <Wordmark href={ROUTES.dashboard} />}
          <Tooltip content={collapsed ? "Expand sidebar" : "Collapse sidebar"} side="bottom">
            <button
              type="button"
              className={styles.iconButton}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              onClick={toggle}
            >
              <HugeiconsIcon
                icon={SidebarLeftIcon}
                size={18}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          </Tooltip>
        </div>
        <Navigation collapsed={collapsed} />
        <div className={styles.sidebarFoot}>
          <Account account={account} collapsed={collapsed} />
        </div>
      </aside>

      <header className={styles.topbar}>
        <Wordmark href={ROUTES.dashboard} />
        <div className={styles.topbarActions}>
          <Account account={account} collapsed />
          <Drawer open={menuOpen} onOpenChange={setMenuOpen}>
            <DrawerTrigger asChild>
              <button type="button" className={styles.iconButton} aria-label="Open navigation">
                <HugeiconsIcon icon={Menu01Icon} size={20} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </DrawerTrigger>
            <DrawerContent side="left" title="Dashboard" className={styles.drawer}>
              <Navigation collapsed={false} onNavigate={() => setMenuOpen(false)} />
            </DrawerContent>
          </Drawer>
        </div>
      </header>

      <div className={styles.content}>{children}</div>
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
          icon: <HugeiconsIcon icon={item.icon} size={18} strokeWidth={1.75} aria-hidden="true" />,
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
                <HugeiconsIcon icon={item.icon} size={18} strokeWidth={1.75} aria-hidden="true" />
                <span className={styles.srOnly}>{item.label}</span>
              </Link>
            </Tooltip>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Account({ account, collapsed }: { account: AccountRecord; collapsed: boolean }) {
  const router = useRouter();
  return (
    <UserMenu
      user={{ ...accountPortrait(account), email: account.email }}
      showName={!collapsed}
      showTheme={false}
      align="start"
      onSignOut={async () => {
        if (await signOut()) router.replace(ROUTES.login);
      }}
    />
  );
}
