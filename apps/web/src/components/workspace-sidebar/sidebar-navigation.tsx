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
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { AnimatedLabel, sidebarTransition, useSidebarExpanded } from "./sidebar-motion";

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

function SectionHeading({ children }: { children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  const expanded = useSidebarExpanded();

  return (
    <AnimatePresence initial={false}>
      {expanded ? (
        <motion.div
          className="flex h-[25px] items-center justify-between overflow-hidden px-2 text-[11px] font-semibold tracking-[0.4px] text-[#8a92a0]"
          initial={reduceMotion ? false : { height: 0, opacity: 0 }}
          animate={{ height: 25, opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={sidebarTransition(reduceMotion, 0.18)}
        >
          <span>{children}</span>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function MarketsHeading({ open }: { open: boolean }) {
  const reduceMotion = useReducedMotion();
  const expanded = useSidebarExpanded();

  return (
    <div aria-hidden={!expanded} inert={!expanded} className="contents">
      <AnimatePresence initial={false}>
        {expanded ? (
          <motion.div
            className="overflow-hidden"
            initial={reduceMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 25, opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={sidebarTransition(reduceMotion, 0.18)}
          >
            <CollapsibleTrigger
              type="button"
              aria-label={open ? m.sidebar_collapse_markets() : m.sidebar_expand_markets()}
              className="group flex h-[25px] w-full items-center justify-between rounded px-2 text-[11px] font-semibold tracking-[0.4px] text-[#8a92a0] outline-none hover:bg-white/70 focus-visible:ring-2 focus-visible:ring-[#1463ff]/40"
            >
              <span>{m.sidebar_markets()}</span>
              <ChevronDown
                aria-hidden="true"
                className="size-3.5 text-[#929aa7] transition-transform duration-200 group-data-[state=closed]:-rotate-90 motion-reduce:duration-0"
              />
            </CollapsibleTrigger>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function NavigationDivider() {
  const expanded = useSidebarExpanded();

  return (
    <div
      className={cn(
        "flex items-center justify-center",
        "transition-[height,width] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:duration-0",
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
  const reduceMotion = useReducedMotion();
  const [marketsOpen, setMarketsOpen] = useState(true);
  const marketsVisible = expanded ? marketsOpen : true;
  const groups: Array<{
    heading: string;
    destinations: SidebarDestination[];
    collapsible?: boolean;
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
      collapsible: true,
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
      className={cn(
        "flex flex-col transition-[padding] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:duration-0",
        expanded ? "px-2" : "items-center gap-1 px-4",
      )}
    >
      {groups.map((group, groupIndex) => {
        const destinations = (
          <SidebarMenu className="gap-0 group-data-[collapsible=icon]:gap-1">
            {group.destinations.map((destination, destinationIndex) => (
              <DestinationButton
                key={destination.label}
                destination={destination}
                active={groupIndex === 0 && destinationIndex === 0 && location.pathname === "/app"}
              />
            ))}
          </SidebarMenu>
        );

        if (group.collapsible) {
          return (
            <Collapsible
              key={group.heading}
              open={marketsVisible}
              onOpenChange={setMarketsOpen}
              className="contents"
            >
              <NavigationDivider />
              <MarketsHeading open={marketsOpen} />
              <CollapsibleContent
                forceMount
                aria-hidden={!marketsVisible}
                inert={!marketsVisible}
                className="contents"
              >
                <AnimatePresence initial={false}>
                  {marketsVisible ? (
                    <motion.div
                      key="market-destinations"
                      className="overflow-hidden"
                      initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                      transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
                    >
                      {destinations}
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </CollapsibleContent>
            </Collapsible>
          );
        }

        return (
          <div key={group.heading} className="contents">
            {groupIndex > 0 ? <NavigationDivider /> : null}
            <SectionHeading>{group.heading}</SectionHeading>
            {destinations}
          </div>
        );
      })}
    </nav>
  );
}
