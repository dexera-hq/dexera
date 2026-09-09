import Activity01Icon from "@hugeicons/core-free-icons/Activity01Icon";
import ArrowRight01Icon from "@hugeicons/core-free-icons/ArrowRight01Icon";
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
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import Settings01Icon from "@hugeicons/core-free-icons/Settings01Icon";
import ShieldCheckIcon from "@hugeicons/core-free-icons/ShieldCheckIcon";
import StarIcon from "@hugeicons/core-free-icons/StarIcon";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useLocation } from "react-router-dom";

import {
  AnimatedSidebar,
  AnimatedSidebarContent,
  AnimatedSidebarFooter,
  AnimatedSidebarGroup,
  AnimatedSidebarGroupContent,
  AnimatedSidebarGroupLabel,
  AnimatedSidebarHeader,
  AnimatedSidebarMenu,
  AnimatedSidebarMenuButton,
  AnimatedSidebarMenuItem,
  useAnimatedSidebar,
} from "@/components/beui/animated-sidebar";
import { CommandPalette, type CommandItem } from "@/components/beui/command-palette";
import {
  MorphPopover,
  MorphPopoverContent,
  MorphPopoverTrigger,
} from "@/components/beui/popover-morph";
import { SharedLayoutBg } from "@/components/beui/shared-layout-bg";
import { useAccess } from "@/lib/access-context";
import { useAuthenticationServices } from "@/lib/authentication-service";
import { localizeHref, m } from "@/lib/i18n";
import { clearPrivateQueries } from "@/lib/query-client";
import { cn } from "@/lib/utils";

type Destination = {
  badge?: string;
  href?: string;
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
      { icon: BitcoinIcon, label: m.sidebar_crypto(), href: localizeHref("/app/crypto") },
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
              {...(destination.href === undefined ? {} : { href: destination.href })}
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

type SearchDestination = Destination & { group: string };

function MarketSearch({ destinations }: { destinations: SearchDestination[] }) {
  const [open, setOpen] = useState(false);
  const items = useMemo<CommandItem[]>(
    () =>
      destinations.map((destination) => ({
        id: `${destination.group}-${destination.label}`,
        label: destination.label,
        group: destination.group,
        icon: destination.icon,
        badge: destination.badge,
        onSelect: () => undefined,
      })),
    [destinations],
  );

  return (
    <>
      <AnimatedSidebarMenu>
        <AnimatedSidebarMenuItem>
          <AnimatedSidebarMenuButton
            icon={<HugeiconsIcon icon={Search01Icon} className="size-4" />}
            onSelect={() => setOpen(true)}
          >
            {m.sidebar_search_markets()}
          </AnimatedSidebarMenuButton>
        </AnimatedSidebarMenuItem>
        <AnimatedSidebarMenuItem>
          <AnimatedSidebarMenuButton
            icon={
              <span className="relative grid size-4 place-items-center">
                <HugeiconsIcon icon={Notification01Icon} className="size-4" />
                <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full border border-card bg-[#ef4444]" />
              </span>
            }
          >
            {m.topbar_notifications()}
          </AnimatedSidebarMenuButton>
        </AnimatedSidebarMenuItem>
      </AnimatedSidebarMenu>
      <CommandPalette
        items={items}
        open={open}
        onOpenChange={setOpen}
        placeholder={m.sidebar_search_markets()}
        emptyMessage={m.admin_no_entries()}
        dialogLabel={m.sidebar_search_markets()}
        closeLabel={m.sidebar_close_search()}
        listLabel={m.sidebar_search_results()}
        defaultGroupLabel={m.sidebar_search_results()}
      />
    </>
  );
}

function userInitials(name: string, email: string) {
  const emailName = email.split("@", 1)[0] ?? "";
  const source = name.trim() || emailName;
  const parts = source.split(/[\s._-]+/u).filter(Boolean);
  const first = parts[0] ?? "";
  const second = parts.length > 1 ? (parts.at(-1) ?? "") : first.slice(1);

  return `${first[0] ?? ""}${second[0] ?? ""}`.toUpperCase() || "DX";
}

const PROFILE_ACTION_CLASS_NAME =
  "flex min-h-9 w-full min-w-0 items-center gap-2.5 overflow-hidden rounded-xl px-3 text-left text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40";

function SidebarProfileMenu() {
  const authentication = useAuthenticationServices();
  const queryClient = useQueryClient();
  const sidebar = useAnimatedSidebar();
  const { user } = useAccess();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const signOutMutation = useMutation({ mutationFn: () => authentication.signOut() });
  const expanded = sidebar.isMobile || sidebar.state === "expanded";
  const name = user?.name.trim() || user?.email || "Dexera";
  const email = user?.email ?? "";
  const profileLabel = m.topbar_user_profile({ name });

  function closeMenu() {
    setOpen(false);
  }

  function closeAfterNavigation() {
    closeMenu();
    if (sidebar.isMobile) sidebar.setOpenMobile(false);
  }

  async function signOut() {
    if (signingOut) return;
    closeMenu();
    setSigningOut(true);
    try {
      const result = await signOutMutation.mutateAsync();
      if (!result.error) await clearPrivateQueries(queryClient);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <MorphPopover open={open} onOpenChange={setOpen} className="w-full">
      <MorphPopoverTrigger>
        <button
          type="button"
          data-slot="sidebar-profile"
          aria-label={profileLabel}
          title={expanded ? undefined : profileLabel}
          className="flex min-h-11 w-full min-w-0 items-center gap-3 overflow-hidden rounded-xl p-1 text-left text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-background text-xs font-semibold text-foreground">
            {userInitials(user?.name ?? "", email)}
          </span>
          <span className="min-w-0 flex-1 group-data-[state=collapsed]/sidebar:hidden">
            <span className="block truncate text-sm font-medium">{name}</span>
            <span className="block truncate text-xs text-muted-foreground">{email}</span>
          </span>
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground group-data-[state=collapsed]/sidebar:hidden"
          />
        </button>
      </MorphPopoverTrigger>
      <MorphPopoverContent
        ariaLabel={profileLabel}
        side="right"
        align="end"
        sideOffset={8}
        radius={12}
        className="dark w-[15.375rem] border-border/80 bg-card p-1.5 text-foreground"
      >
        <SharedLayoutBg
          inset={0}
          pillClassName="rounded-xl bg-muted/70"
          pillContainerClassName="inset-y-auto top-0 h-9"
          data-slot="profile-actions"
          className="gap-0.5"
        >
          {user?.role === "admin" ? (
            <div key="admin" data-slot="profile-action-item">
              <a
                href={localizeHref("/app/admin")}
                aria-current={location.pathname === "/app/admin" ? "page" : undefined}
                onClick={closeAfterNavigation}
                className={cn(
                  PROFILE_ACTION_CLASS_NAME,
                  location.pathname === "/app/admin" && "bg-muted text-foreground",
                )}
              >
                <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
                  <HugeiconsIcon icon={ShieldCheckIcon} className="size-4" />
                </span>
                <span>{m.sidebar_access_admin()}</span>
              </a>
            </div>
          ) : null}
          <div key="help" data-slot="profile-action-item">
            <button type="button" onClick={closeMenu} className={PROFILE_ACTION_CLASS_NAME}>
              <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
                <HugeiconsIcon icon={HelpCircleIcon} className="size-4" />
              </span>
              <span>{m.sidebar_help_center()}</span>
            </button>
          </div>
          <div key="settings" data-slot="profile-action-item">
            <button type="button" onClick={closeMenu} className={PROFILE_ACTION_CLASS_NAME}>
              <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
                <HugeiconsIcon icon={Settings01Icon} className="size-4" />
              </span>
              <span>{m.sidebar_settings()}</span>
            </button>
          </div>
          <div key="sign-out" data-slot="profile-action-item">
            <button
              type="button"
              disabled={signingOut}
              onClick={() => void signOut()}
              className={PROFILE_ACTION_CLASS_NAME}
            >
              <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
                <HugeiconsIcon icon={Logout03Icon} className="size-4" />
              </span>
              <span>{m.common_sign_out()}</span>
            </button>
          </div>
        </SharedLayoutBg>
      </MorphPopoverContent>
    </MorphPopover>
  );
}

export function WorkspaceSidebar() {
  const location = useLocation();
  const groups = navigationGroups();

  return (
    <AnimatedSidebar
      ariaLabel={m.sidebar_navigation()}
      mobileCloseLabel={m.sidebar_mobile_close()}
      variant="inset"
      collapsible="icon"
      className="dark text-foreground"
      panelClassName="bg-card"
    >
      <AnimatedSidebarHeader className="p-3 pb-2">
        <div
          data-slot="workspace-sidebar-topbar"
          className="flex h-(--workspace-topbar-height) items-center gap-3 overflow-hidden px-2 md:pb-2"
        >
          <img
            src="/media/dexera-logo-blue.png"
            alt=""
            className="size-9 max-w-none shrink-0 rounded-lg object-cover"
          />
          <div className="min-w-0 flex-1 group-data-[state=collapsed]/sidebar:hidden">
            <p className="font-semibold">Dexera</p>
            <p className="truncate text-xs text-muted-foreground">{m.sidebar_product_tagline()}</p>
          </div>
        </div>
      </AnimatedSidebarHeader>

      <AnimatedSidebarContent className="px-2 pt-1">
        <nav aria-label={m.sidebar_markets_navigation()}>
          <AnimatedSidebarGroup className="pb-2">
            <AnimatedSidebarGroupContent>
              <MarketSearch
                destinations={[
                  ...groups.discover.map((destination) => ({
                    ...destination,
                    group: m.sidebar_discover(),
                  })),
                  ...groups.track.map((destination) => ({
                    ...destination,
                    group: m.sidebar_track(),
                  })),
                  ...groups.markets.map((destination) => ({
                    ...destination,
                    group: m.sidebar_markets(),
                  })),
                ]}
              />
            </AnimatedSidebarGroupContent>
          </AnimatedSidebarGroup>
          <AnimatedSidebarGroup className="pt-1">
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
            <AnimatedSidebarGroupLabel>{m.sidebar_markets()}</AnimatedSidebarGroupLabel>
            <AnimatedSidebarGroupContent>
              <DestinationMenu
                destinations={groups.markets}
                activeIndex={location.pathname === "/app/crypto" ? 1 : undefined}
              />
            </AnimatedSidebarGroupContent>
          </AnimatedSidebarGroup>
        </nav>
      </AnimatedSidebarContent>

      <AnimatedSidebarFooter className="gap-3 border-none p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <SidebarProfileMenu />
      </AnimatedSidebarFooter>
    </AnimatedSidebar>
  );
}
