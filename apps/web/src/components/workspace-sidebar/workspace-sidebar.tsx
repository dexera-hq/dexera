import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { MarketSearch } from "./market-search";
import { SetupProgressCard } from "./setup-progress-card";
import { SidebarAccount } from "./sidebar-account";
import { useSidebarExpanded } from "./sidebar-motion";
import { MarketNavigation } from "./sidebar-navigation";
import { SidebarUtilities } from "./sidebar-utilities";

export function WorkspaceSidebar() {
  const expanded = useSidebarExpanded();

  return (
    <Sidebar
      mobileTitle={m.sidebar_navigation()}
      mobileDescription={m.sidebar_mobile_description()}
      collapsible="icon"
      className="border-r border-[#e2e5ea] bg-[#f6f7f9] text-[#1d2433]"
    >
      <aside aria-label={m.sidebar_navigation()} className="contents">
        <SidebarHeader className="gap-2 px-0 pb-0 pt-3">
          <SidebarAccount />
          <SidebarSeparator className="mx-0 w-full bg-[#e3e6ea]" />
          <MarketSearch />
        </SidebarHeader>
        <SidebarContent className="gap-0 overflow-y-auto pt-2">
          <MarketNavigation />
          <div aria-hidden="true" className="min-h-6 flex-1" />
          <SetupProgressCard />
        </SidebarContent>
        <SidebarSeparator className="mx-0 w-full bg-[#e3e6ea]" />
        <SidebarFooter className={cn("gap-0 px-2 pb-2.5 pt-2", !expanded && "items-center px-5")}>
          <SidebarUtilities />
        </SidebarFooter>
      </aside>
    </Sidebar>
  );
}
