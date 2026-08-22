import {
  Activity,
  Bell,
  Bitcoin,
  ChartCandlestick,
  ChevronDown,
  Flame,
  Gem,
  Landmark,
  MailOpen,
  Newspaper,
  Star,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";

import {
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { AnimatedLabel, useSidebarExpanded } from "./sidebar-motion";

type SidebarDestination = {
  badge?: string;
  icon: LucideIcon;
  label: string;
};

function DestinationButton({
  destination,
  active = false,
}: {
  destination: SidebarDestination;
  active?: boolean;
}) {
  const expanded = useSidebarExpanded();
  const Icon = destination.icon;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        isActive={active}
        tooltip={destination.label}
        aria-label={destination.label}
        className={cn(
          "h-7 rounded-md px-2 text-[13px] font-normal text-[#5e6775] hover:bg-white hover:text-[#252c39]",
          "data-[active=true]:border data-[active=true]:border-[#e6e8ec] data-[active=true]:bg-white data-[active=true]:font-medium data-[active=true]:text-[#252c39] data-[active=true]:shadow-[0_1px_2px_#1118270a]",
          "group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:p-0!",
        )}
      >
        <Icon
          aria-hidden="true"
          className={cn(
            "size-4 text-[#6f7886] group-data-[collapsible=icon]:size-[18px]",
            active && "text-[#252c39]",
          )}
          strokeWidth={1.8}
        />
        <AnimatedLabel>{destination.label}</AnimatedLabel>
      </SidebarMenuButton>
      {destination.badge && expanded ? (
        <SidebarMenuBadge className="right-2 top-1 h-[18px] min-w-0 rounded-full bg-[#e8ebf0] px-1.5 text-[10px] font-semibold text-[#616a78]">
          {destination.badge}
        </SidebarMenuBadge>
      ) : null}
    </SidebarMenuItem>
  );
}

function SectionHeading({ children, chevron = false }: { children: ReactNode; chevron?: boolean }) {
  return (
    <div className="flex h-[25px] items-center justify-between px-2 text-[11px] font-semibold tracking-[0.4px] text-[#8a92a0]">
      <span>{children}</span>
      {chevron ? <ChevronDown aria-hidden="true" className="size-3.5 text-[#929aa7]" /> : null}
    </div>
  );
}

function NavigationDivider() {
  const expanded = useSidebarExpanded();

  return (
    <div
      className={cn(
        "flex items-center justify-center",
        expanded ? "h-[17px] w-full" : "h-[13px] w-10",
      )}
    >
      <div aria-hidden="true" className="h-px w-full bg-[#e3e6ea]" />
    </div>
  );
}

export function MarketNavigation() {
  const location = useLocation();
  const expanded = useSidebarExpanded();
  const groups: Array<{
    heading: string;
    destinations: SidebarDestination[];
    chevron?: boolean;
  }> = [
    {
      heading: m.sidebar_discover(),
      destinations: [
        { icon: Activity, label: m.sidebar_market_pulse() },
        { icon: Flame, label: m.sidebar_trending_now(), badge: "24" },
        { icon: Newspaper, label: m.sidebar_market_news() },
      ],
    },
    {
      heading: m.sidebar_track(),
      destinations: [
        { icon: Star, label: m.sidebar_watchlists(), badge: "12" },
        { icon: Bell, label: m.sidebar_price_alerts(), badge: "4" },
        { icon: MailOpen, label: m.sidebar_daily_briefing() },
      ],
    },
    {
      heading: m.sidebar_markets(),
      chevron: true,
      destinations: [
        { icon: ChartCandlestick, label: m.sidebar_stocks() },
        { icon: Bitcoin, label: m.sidebar_crypto() },
        { icon: Landmark, label: m.sidebar_forex() },
        { icon: Gem, label: m.sidebar_commodities() },
      ],
    },
  ];

  return (
    <nav
      aria-label={m.sidebar_markets_navigation()}
      className={cn("flex flex-col", expanded ? "px-2" : "items-center gap-1 px-4")}
    >
      {groups.map((group, groupIndex) => (
        <div key={group.heading} className="contents">
          {groupIndex > 0 ? <NavigationDivider /> : null}
          {expanded ? (
            <SectionHeading chevron={group.chevron ?? false}>{group.heading}</SectionHeading>
          ) : null}
          <SidebarMenu className="gap-0 group-data-[collapsible=icon]:gap-1">
            {group.destinations.map((destination, destinationIndex) => (
              <DestinationButton
                key={destination.label}
                destination={destination}
                active={groupIndex === 0 && destinationIndex === 0 && location.pathname === "/app"}
              />
            ))}
          </SidebarMenu>
        </div>
      ))}
    </nav>
  );
}
