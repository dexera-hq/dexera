import {
  Activity,
  Bell,
  ChevronsLeft,
  Gauge,
  House,
  Megaphone,
  Newspaper,
  ShieldCheck,
  Wallet,
  Zap,
} from "lucide-react";
import { useLocation } from "react-router-dom";

import { useAccess } from "@/lib/access-context";
import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { AccountMenu } from "./account-menu";
import { CollapsedTooltip, SectionLabel, SidebarItem, SidebarUtility } from "./sidebar-controls";
import { useCollapsedSidebar } from "./use-collapsed-sidebar";

export function WorkspaceSidebar() {
  const location = useLocation();
  const { user } = useAccess();
  const [collapsed, setCollapsed] = useCollapsedSidebar();
  const isAdmin = user?.role === "admin";

  return (
    <aside
      aria-label={m.sidebar_navigation()}
      data-collapsed={collapsed ? "true" : "false"}
      className={cn(
        "sticky top-0 z-40 flex h-dvh shrink-0 flex-col overflow-visible text-white transition-[width,padding] duration-200",
        collapsed
          ? "w-[72px] items-center gap-3.5 bg-[#050506] px-3 pb-3.5 pt-[18px]"
          : "w-[264px] gap-2 bg-[#070707] p-3 shadow-[inset_-1px_0_0_#242424]",
      )}
    >
      {collapsed ? (
        <CollapsedTooltip label={m.sidebar_expand()}>
          <button
            type="button"
            aria-label={m.sidebar_expand()}
            onClick={() => setCollapsed(false)}
            className="size-12 overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff]"
          >
            <img src="/media/dexera-logo-blue.png" alt="" className="size-full object-cover" />
          </button>
        </CollapsedTooltip>
      ) : (
        <div className="flex h-[60px] w-full items-center gap-3 p-2">
          <img
            src="/media/dexera-logo-blue.png"
            alt=""
            className="size-10 shrink-0 rounded-[11px] object-cover"
          />
          <span className="min-w-0 flex-1 text-[17px] font-bold text-white">Dexera</span>
          <button
            type="button"
            aria-label={m.sidebar_collapse()}
            onClick={() => setCollapsed(true)}
            className="flex size-8 items-center justify-center rounded-lg text-[#8d8d8d] hover:bg-[#151515] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0b6dff]"
          >
            <ChevronsLeft aria-hidden="true" className="size-[18px]" strokeWidth={2.4} />
          </button>
        </div>
      )}

      <nav
        className={cn(
          "flex min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto",
          collapsed && "items-center",
        )}
      >
        {collapsed ? null : <SectionLabel>{m.sidebar_overview()}</SectionLabel>}
        <SidebarItem
          active={location.pathname === "/app"}
          collapsed={collapsed}
          href="/app"
          icon={House}
          label={m.sidebar_home()}
        />
        <SidebarItem collapsed={collapsed} icon={Wallet} label={m.sidebar_wallet_tracker()} />
        {collapsed ? (
          <div aria-hidden="true" className="my-[5px] h-px w-10 bg-[#242424]" />
        ) : (
          <SectionLabel>{m.sidebar_market_discovery()}</SectionLabel>
        )}
        <SidebarItem collapsed={collapsed} icon={Activity} label={m.sidebar_asset_explorer()} />
        <SidebarItem collapsed={collapsed} icon={Gauge} label={m.sidebar_sentiment()} />
        <SidebarItem collapsed={collapsed} icon={Newspaper} label={m.sidebar_news()} />
        {isAdmin ? (
          <>
            {collapsed ? (
              <div aria-hidden="true" className="my-[5px] h-px w-10 bg-[#242424]" />
            ) : (
              <SectionLabel>{m.sidebar_admin()}</SectionLabel>
            )}
            <SidebarItem
              active={location.pathname === "/admin/waitlist"}
              collapsed={collapsed}
              href="/admin/waitlist"
              icon={ShieldCheck}
              label={m.admin_title()}
            />
          </>
        ) : null}
      </nav>

      <div className={cn("relative flex w-full flex-col gap-1", collapsed && "items-center")}>
        <div
          aria-hidden="true"
          className={cn("h-px bg-[#242424]", collapsed ? "w-10" : "w-full")}
        />
        {collapsed ? null : (
          <>
            <div aria-hidden="true" className="h-3" />
            <button
              type="button"
              aria-disabled="true"
              onClick={() => undefined}
              className="flex h-[42px] w-full items-center justify-center gap-2 rounded-[10px] bg-[#0b6dff] text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <Zap aria-hidden="true" className="size-[18px]" strokeWidth={2.4} />
              {m.sidebar_choose_plan()}
            </button>
          </>
        )}
        <SidebarUtility collapsed={collapsed} icon={Megaphone} label={m.sidebar_whats_new()} dot />
        <SidebarUtility collapsed={collapsed} icon={Bell} label={m.sidebar_notifications()} />
        {user ? <AccountMenu collapsed={collapsed} user={user} /> : null}
      </div>
    </aside>
  );
}
