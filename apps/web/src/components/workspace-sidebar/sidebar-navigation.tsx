import {
  Activity,
  Bell,
  Bitcoin,
  ChartCandlestick,
  Flame,
  Gem,
  Landmark,
  MailOpen,
  Newspaper,
  Star,
} from "lucide-react";
import { useLocation } from "react-router-dom";

import { m } from "@/lib/i18n";

import { CollapsibleMarketsSection } from "./collapsible-markets-section";
import type { SidebarDestination } from "./sidebar-destination-menu";
import { SidebarNavigationSection } from "./sidebar-navigation-section";

function navigationGroups(): {
  discover: SidebarDestination[];
  track: SidebarDestination[];
  markets: SidebarDestination[];
} {
  return {
    discover: [
      { icon: Activity, label: m.sidebar_market_pulse() },
      { icon: Flame, label: m.sidebar_trending_now(), badge: "24" },
      { icon: Newspaper, label: m.sidebar_market_news() },
    ],
    track: [
      { icon: Star, label: m.sidebar_watchlists(), badge: "12" },
      { icon: Bell, label: m.sidebar_price_alerts(), badge: "4" },
      { icon: MailOpen, label: m.sidebar_daily_briefing() },
    ],
    markets: [
      { icon: ChartCandlestick, label: m.sidebar_stocks() },
      { icon: Bitcoin, label: m.sidebar_crypto() },
      { icon: Landmark, label: m.sidebar_forex() },
      { icon: Gem, label: m.sidebar_commodities() },
    ],
  };
}

export function MarketNavigation() {
  const location = useLocation();
  const groups = navigationGroups();

  return (
    <nav
      aria-label={m.sidebar_markets_navigation()}
      className="flex flex-col px-2 group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:gap-1 group-data-[collapsible=icon]:px-5"
    >
      <SidebarNavigationSection
        heading={m.sidebar_discover()}
        destinations={groups.discover}
        activeIndex={location.pathname === "/app" ? 0 : undefined}
      />
      <SidebarNavigationSection divider heading={m.sidebar_track()} destinations={groups.track} />
      <CollapsibleMarketsSection destinations={groups.markets} />
    </nav>
  );
}
