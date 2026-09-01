import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  Bell,
  Bitcoin,
  ChartCandlestick,
  CircleHelp,
  Flame,
  Gem,
  Landmark,
  LogOut,
  MailOpen,
  Newspaper,
  PanelLeftClose,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  type LucideIcon,
} from "lucide-react";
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
  icon: LucideIcon;
  label: string;
};

function navigationGroups() {
  return {
    discover: [
      { icon: Activity, label: m.sidebar_market_pulse() },
      { icon: Flame, label: m.sidebar_trending_now(), badge: "24" },
      { icon: Newspaper, label: m.sidebar_market_news() },
    ] satisfies Destination[],
    track: [
      { icon: Star, label: m.sidebar_watchlists(), badge: "12" },
      { icon: Bell, label: m.sidebar_price_alerts(), badge: "4" },
      { icon: MailOpen, label: m.sidebar_daily_briefing() },
    ] satisfies Destination[],
    markets: [
      { icon: ChartCandlestick, label: m.sidebar_stocks() },
      { icon: Bitcoin, label: m.sidebar_crypto() },
      { icon: Landmark, label: m.sidebar_forex() },
      { icon: Gem, label: m.sidebar_commodities() },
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
        const Icon = destination.icon;
        return (
          <AnimatedSidebarMenuItem key={destination.label}>
            <AnimatedSidebarMenuButton
              icon={<Icon className="size-4" />}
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
        <Sparkles className="absolute left-4 top-4 size-5 text-white" aria-hidden="true" />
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
            icon={<ShieldCheck className="size-4" />}
            isActive={location.pathname === "/app/admin"}
          >
            {m.sidebar_access_admin()}
          </AnimatedSidebarMenuButton>
        </AnimatedSidebarMenuItem>
      ) : null}
      <AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuButton icon={<CircleHelp className="size-4" />}>
          {m.sidebar_help_center()}
        </AnimatedSidebarMenuButton>
      </AnimatedSidebarMenuItem>
      <AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuButton icon={<Settings className="size-4" />}>
          {m.sidebar_settings()}
        </AnimatedSidebarMenuButton>
      </AnimatedSidebarMenuItem>
      <AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuButton
          icon={<LogOut className="size-4" />}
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
      panelClassName="bg-card"
    >
      <AnimatedSidebarHeader className="border-b border-border">
        <div
          data-slot="workspace-sidebar-topbar"
          className={cn(
            "relative flex h-(--workspace-topbar-height) items-center gap-3",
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
              <PanelLeftClose className="size-4" />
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
                  const Icon = destination.icon;
                  return (
                    <AnimatedSidebarMenuSubItem key={destination.label}>
                      <AnimatedSidebarMenuSubButton icon={<Icon className="size-4" />}>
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

      <AnimatedSidebarFooter>
        <SidebarUtilities />
      </AnimatedSidebarFooter>
    </AnimatedSidebar>
  );
}
