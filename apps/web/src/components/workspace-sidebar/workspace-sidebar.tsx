import Activity01Icon from "@hugeicons/core-free-icons/Activity01Icon";
import BitcoinIcon from "@hugeicons/core-free-icons/BitcoinIcon";
import ChartCandlestickIcon from "@hugeicons/core-free-icons/ChartCandlestickIcon";
import FireIcon from "@hugeicons/core-free-icons/FireIcon";
import GemIcon from "@hugeicons/core-free-icons/GemIcon";
import HelpCircleIcon from "@hugeicons/core-free-icons/HelpCircleIcon";
import LandmarkIcon from "@hugeicons/core-free-icons/LandmarkIcon";
import Logout03Icon from "@hugeicons/core-free-icons/Logout03Icon";
import MailOpenIcon from "@hugeicons/core-free-icons/MailOpenIcon";
import NewspaperIcon from "@hugeicons/core-free-icons/NewspaperIcon";
import Notification01Icon from "@hugeicons/core-free-icons/Notification01Icon";
import PanelLeftCloseIcon from "@hugeicons/core-free-icons/PanelLeftCloseIcon";
import Settings01Icon from "@hugeicons/core-free-icons/Settings01Icon";
import ShieldCheckIcon from "@hugeicons/core-free-icons/ShieldCheckIcon";
import SparklesIcon from "@hugeicons/core-free-icons/SparklesIcon";
import StarIcon from "@hugeicons/core-free-icons/StarIcon";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";

import {
  AnimatedSidebar,
  AnimatedSidebarContent,
  AnimatedSidebarFooter,
  AnimatedSidebarGroup,
  AnimatedSidebarGroupContent,
  AnimatedSidebarGroupLabel,
  AnimatedSidebarGroupTrigger,
  AnimatedSidebarHeader,
  AnimatedSidebarMenu,
  AnimatedSidebarMenuButton,
  AnimatedSidebarMenuItem,
  AnimatedSidebarMenuSub,
  AnimatedSidebarMenuSubButton,
  AnimatedSidebarMenuSubItem,
  useAnimatedSidebar,
} from "@/components/beui/animated-sidebar";
import { Button } from "@/components/beui/button";
import { MorphingSearch, type MorphingSearchItem } from "@/components/beui/morphing-search";
import { useAccess } from "@/lib/access-context";
import { useAuthenticationServices } from "@/lib/authentication-service";
import { localizeHref, m } from "@/lib/i18n";
import { clearPrivateQueries } from "@/lib/query-client";
import { cn } from "@/lib/utils";

type Destination = {
  badge?: string;
  icon: IconSvgElement;
  label: string;
};

function navigationGroups() {
  return {
    discover: [
      { icon: Activity01Icon, label: m.sidebar_market_pulse() },
      { icon: FireIcon, label: m.sidebar_trending_now(), badge: "24" },
      { icon: NewspaperIcon, label: m.sidebar_market_news() },
    ] satisfies Destination[],
    track: [
      { icon: StarIcon, label: m.sidebar_watchlists(), badge: "12" },
      { icon: Notification01Icon, label: m.sidebar_price_alerts(), badge: "4" },
      { icon: MailOpenIcon, label: m.sidebar_daily_briefing() },
    ] satisfies Destination[],
    markets: [
      { icon: ChartCandlestickIcon, label: m.sidebar_stocks() },
      { icon: BitcoinIcon, label: m.sidebar_crypto() },
      { icon: LandmarkIcon, label: m.sidebar_forex() },
      { icon: GemIcon, label: m.sidebar_commodities() },
    ] satisfies Destination[],
  };
}

function DestinationMenu({
  destinations,
  activeIndex,
}: {
  destinations: Destination[];
  activeIndex?: number | undefined;
}) {
  return (
    <AnimatedSidebarMenu>
      {destinations.map((destination, index) => {
        return (
          <AnimatedSidebarMenuItem key={destination.label}>
            <AnimatedSidebarMenuButton
              icon={<HugeiconsIcon icon={destination.icon} className="size-4" />}
              badge={destination.badge}
              isActive={index === activeIndex}
            >
              {destination.label}
            </AnimatedSidebarMenuButton>
          </AnimatedSidebarMenuItem>
        );
      })}
    </AnimatedSidebarMenu>
  );
}

function MarketSearch({ destinations }: { destinations: Destination[] }) {
  const sidebar = useAnimatedSidebar();
  const [open, setOpen] = useState(false);
  const items = useMemo<MorphingSearchItem[]>(
    () =>
      destinations.map((destination) => ({
        id: destination.label,
        title: destination.label,
        icon: destination.icon,
      })),
    [destinations],
  );

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || (!event.metaKey && !event.ctrlKey)) return;
      event.preventDefault();
      if (!sidebar.isMobile && sidebar.state === "collapsed") sidebar.setOpen(true);
      if (sidebar.isMobile) sidebar.setOpenMobile(true);
      setOpen(true);
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [sidebar]);

  return (
    <MorphingSearch
      items={items}
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen && !sidebar.isMobile && sidebar.state === "collapsed") {
          sidebar.setOpen(true);
        }
        setOpen(nextOpen);
      }}
      shortcut=""
      shortcutLabel="⌘K"
      iconOnly={!sidebar.isMobile && sidebar.state === "collapsed"}
      expandPanelWidth={false}
      placeholder={m.sidebar_search_markets()}
      emptyMessage={m.admin_no_entries()}
      openLabel={m.sidebar_search_markets()}
      closeLabel={m.sidebar_close_search()}
      resultsLabel={m.sidebar_search_results()}
      className="w-full"
    />
  );
}

function SetupProgressCard() {
  const sidebar = useAnimatedSidebar();
  if (!sidebar.isMobile && sidebar.state === "collapsed") return null;

  return (
    <section
      aria-labelledby="sidebar-setup-title"
      className="mt-auto shrink-0 overflow-hidden rounded-3xl border border-border bg-card shadow-sm"
    >
      <div className="relative h-24 overflow-hidden">
        <img src="/media/dexera-sidebar-setup.jpg" alt="" className="size-full object-cover" />
        <div className="absolute inset-0 bg-black/20" />
        <HugeiconsIcon
          icon={SparklesIcon}
          className="absolute left-4 top-4 size-5 text-white"
          aria-hidden="true"
        />
      </div>
      <div className="space-y-3 p-4">
        <div>
          <h2 id="sidebar-setup-title" className="text-sm font-semibold">
            {m.sidebar_setup_title()}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {m.sidebar_setup_description()}
          </p>
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>{m.sidebar_setup_step({ step: 2, total: 3 })}</span>
          <Button type="button" variant="secondary" size="sm" aria-disabled="true">
            {m.sidebar_setup_continue()}
          </Button>
        </div>
      </div>
    </section>
  );
}

function SidebarUtilities() {
  const authentication = useAuthenticationServices();
  const queryClient = useQueryClient();
  const { user } = useAccess();
  const location = useLocation();
  const [signingOut, setSigningOut] = useState(false);
  const signOutMutation = useMutation({ mutationFn: () => authentication.signOut() });

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const result = await signOutMutation.mutateAsync();
      if (!result.error) await clearPrivateQueries(queryClient);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <AnimatedSidebarMenu>
      {user?.role === "admin" ? (
        <AnimatedSidebarMenuItem>
          <AnimatedSidebarMenuButton
            href={localizeHref("/app/admin")}
            icon={<HugeiconsIcon icon={ShieldCheckIcon} className="size-4" />}
            isActive={location.pathname === "/app/admin"}
          >
            {m.sidebar_access_admin()}
          </AnimatedSidebarMenuButton>
        </AnimatedSidebarMenuItem>
      ) : null}
      <AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuButton
          icon={<HugeiconsIcon icon={HelpCircleIcon} className="size-4" />}
        >
          {m.sidebar_help_center()}
        </AnimatedSidebarMenuButton>
      </AnimatedSidebarMenuItem>
      <AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuButton
          icon={<HugeiconsIcon icon={Settings01Icon} className="size-4" />}
        >
          {m.sidebar_settings()}
        </AnimatedSidebarMenuButton>
      </AnimatedSidebarMenuItem>
      <AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuButton
          icon={<HugeiconsIcon icon={Logout03Icon} className="size-4" />}
          disabled={signingOut}
          onSelect={() => void signOut()}
        >
          {m.common_sign_out()}
        </AnimatedSidebarMenuButton>
      </AnimatedSidebarMenuItem>
    </AnimatedSidebarMenu>
  );
}

export function WorkspaceSidebar() {
  const sidebar = useAnimatedSidebar();
  const location = useLocation();
  const groups = navigationGroups();
  const [marketsOpen, setMarketsOpen] = useState(true);

  return (
    <AnimatedSidebar
      ariaLabel={m.sidebar_navigation()}
      mobileCloseLabel={m.sidebar_mobile_close()}
      variant="inset"
      collapsible="icon"
      className="dark text-foreground"
      panelClassName="bg-card"
    >
      <AnimatedSidebarHeader className="border-b border-border pt-0">
        <div
          data-slot="workspace-sidebar-topbar"
          className={cn(
            "relative flex h-(--workspace-topbar-height) items-center gap-3 md:pb-2",
            !sidebar.isMobile && sidebar.state === "collapsed" && "justify-center",
          )}
        >
          <img
            src="/media/dexera-logo-blue.png"
            alt=""
            className="size-9 shrink-0 rounded-xl object-cover"
          />
          {(sidebar.isMobile || sidebar.state === "expanded") && (
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Dexera</p>
              <p className="truncate text-xs text-muted-foreground">
                {m.sidebar_product_tagline()}
              </p>
            </div>
          )}
          {!sidebar.isMobile && sidebar.state === "expanded" ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={m.sidebar_collapse()}
              onClick={() => sidebar.setOpen(false)}
            >
              <HugeiconsIcon icon={PanelLeftCloseIcon} className="size-4" />
            </Button>
          ) : null}
          {!sidebar.isMobile && sidebar.state === "collapsed" ? (
            <button
              type="button"
              aria-label={m.sidebar_expand()}
              className="absolute inset-0"
              onClick={() => sidebar.setOpen(true)}
            />
          ) : null}
        </div>
        <MarketSearch destinations={[...groups.discover, ...groups.track, ...groups.markets]} />
      </AnimatedSidebarHeader>

      <AnimatedSidebarContent>
        <nav aria-label={m.sidebar_markets_navigation()} className="space-y-2">
          <AnimatedSidebarGroup>
            <AnimatedSidebarGroupLabel>{m.sidebar_discover()}</AnimatedSidebarGroupLabel>
            <AnimatedSidebarGroupContent>
              <DestinationMenu
                destinations={groups.discover}
                activeIndex={location.pathname === "/app" ? 0 : undefined}
              />
            </AnimatedSidebarGroupContent>
          </AnimatedSidebarGroup>
          <AnimatedSidebarGroup>
            <AnimatedSidebarGroupLabel>{m.sidebar_track()}</AnimatedSidebarGroupLabel>
            <AnimatedSidebarGroupContent>
              <DestinationMenu destinations={groups.track} />
            </AnimatedSidebarGroupContent>
          </AnimatedSidebarGroup>
          <AnimatedSidebarGroup>
            <AnimatedSidebarGroupTrigger
              open={marketsOpen}
              onClick={() => setMarketsOpen((current) => !current)}
            >
              {m.sidebar_markets()}
            </AnimatedSidebarGroupTrigger>
            <AnimatedSidebarGroupContent>
              <AnimatedSidebarMenuSub open={marketsOpen}>
                {groups.markets.map((destination) => {
                  return (
                    <AnimatedSidebarMenuSubItem key={destination.label}>
                      <AnimatedSidebarMenuSubButton
                        icon={<HugeiconsIcon icon={destination.icon} className="size-4" />}
                      >
                        {destination.label}
                      </AnimatedSidebarMenuSubButton>
                    </AnimatedSidebarMenuSubItem>
                  );
                })}
              </AnimatedSidebarMenuSub>
            </AnimatedSidebarGroupContent>
          </AnimatedSidebarGroup>
        </nav>
        <SetupProgressCard />
      </AnimatedSidebarContent>

      <AnimatedSidebarFooter className="pb-[max(1rem,env(safe-area-inset-bottom))]">
        <SidebarUtilities />
      </AnimatedSidebarFooter>
    </AnimatedSidebar>
  );
}
