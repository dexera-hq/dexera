import {
  Activity,
  Bell,
  Bitcoin,
  ChartCandlestick,
  ChevronDown,
  CircleHelp,
  Flame,
  Gem,
  Landmark,
  LogOut,
  MailOpen,
  Newspaper,
  PanelLeftClose,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { Button } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAccess } from "@/lib/access-context";
import { authClient } from "@/lib/auth-client";
import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type SidebarDestination = {
  badge?: string;
  icon: LucideIcon;
  label: string;
};

function AnimatedLabel({ children, className }: { children: ReactNode; className?: string }) {
  const { isMobile, state } = useSidebar();
  const reduceMotion = useReducedMotion();
  const expanded = isMobile || state === "expanded";

  return (
    <AnimatePresence initial={false}>
      {expanded ? (
        <motion.span
          className={className}
          initial={reduceMotion ? false : { opacity: 0, x: -4 }}
          animate={{ opacity: 1, x: 0 }}
          {...(reduceMotion ? {} : { exit: { opacity: 0, x: -4 } })}
          transition={{ duration: reduceMotion ? 0 : 0.14 }}
        >
          {children}
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}

function SidebarDestinationButton({
  destination,
  active = false,
}: {
  destination: SidebarDestination;
  active?: boolean;
}) {
  const { isMobile, state } = useSidebar();
  const expanded = isMobile || state === "expanded";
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
  const { isMobile, state } = useSidebar();
  const expanded = isMobile || state === "expanded";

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

function SetupProgressCard() {
  const { isMobile, state } = useSidebar();
  const reduceMotion = useReducedMotion();
  const expanded = isMobile || state === "expanded";

  return (
    <AnimatePresence initial={false}>
      {expanded ? (
        <motion.section
          aria-labelledby="sidebar-setup-title"
          className="mx-2 mb-2 mt-auto h-[210px] shrink-0 overflow-hidden rounded-xl bg-white"
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          {...(reduceMotion ? {} : { exit: { opacity: 0, y: 8 } })}
          transition={{ duration: reduceMotion ? 0 : 0.18 }}
        >
          <div className="relative h-[82px] overflow-hidden">
            <img src="/media/dexera-sidebar-setup.jpg" alt="" className="size-full object-cover" />
            <div className="absolute left-1/2 top-2.5 grid size-10 -translate-x-1/2 place-items-center rounded-full bg-white">
              <Sparkles aria-hidden="true" className="size-5 text-[#1463ff]" />
            </div>
            <div className="absolute left-1/2 top-[55px] flex h-[22px] -translate-x-1/2 items-center rounded-full bg-[#20242c] px-3 text-[9px] font-semibold text-white">
              {m.sidebar_setup_connect()}
            </div>
          </div>
          <div className="flex h-32 flex-col justify-between px-3.5 pb-2.5 pt-3">
            <div className="space-y-[3px]">
              <h2 id="sidebar-setup-title" className="text-sm font-semibold text-[#252c39]">
                {m.sidebar_setup_title()}
              </h2>
              <p className="text-[11px] leading-[1.35] text-[#7a8290]">
                {m.sidebar_setup_description()}
              </p>
            </div>
            <div className="flex h-[27px] items-center justify-between">
              <div className="flex items-center gap-[7px]">
                <div className="relative grid size-[27px] place-items-center">
                  <svg
                    aria-hidden="true"
                    className="absolute inset-0 size-[27px] -rotate-90"
                    viewBox="0 0 27 27"
                  >
                    <circle
                      cx="13.5"
                      cy="13.5"
                      r="10.5"
                      fill="none"
                      stroke="#e8ecf2"
                      strokeWidth="3"
                    />
                    <circle
                      cx="13.5"
                      cy="13.5"
                      r="10.5"
                      fill="none"
                      stroke="#1463ff"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeDasharray="43.98 65.97"
                    />
                  </svg>
                  <span className="relative text-[8px] font-semibold text-[#4b5563]">2/3</span>
                </div>
                <span className="text-[10px] font-medium text-[#6f7784]">
                  {m.sidebar_setup_step({ step: 2, total: 3 })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-disabled="true"
                  className="h-[27px] px-1 text-[10px] font-medium text-[#6f7784] hover:bg-transparent"
                >
                  {m.sidebar_setup_skip()}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  aria-disabled="true"
                  className="h-[27px] rounded-[7px] bg-[#f0f2f5] px-[9px] text-[10px] font-semibold text-[#303744] hover:bg-[#e8ebf0]"
                >
                  {m.sidebar_setup_continue()}
                </Button>
              </div>
            </div>
          </div>
        </motion.section>
      ) : null}
    </AnimatePresence>
  );
}

function SidebarAccount() {
  const { isMobile, setOpen, state } = useSidebar();
  const reduceMotion = useReducedMotion();
  const expanded = isMobile || state === "expanded";

  if (!expanded) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={m.sidebar_expand()}
            onClick={() => setOpen(true)}
            className="h-12 w-14 p-0 hover:bg-transparent"
          >
            <img
              src="/media/dexera-logo-blue.png"
              alt=""
              className="size-[34px] rounded-[9px] object-cover"
            />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{m.sidebar_expand()}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <motion.div
      className="mx-2 flex h-12 items-center gap-2.5 px-2"
      initial={false}
      animate={{ opacity: 1 }}
      transition={{ duration: reduceMotion ? 0 : 0.16 }}
    >
      <img
        src="/media/dexera-logo-blue.png"
        alt=""
        className="size-[34px] shrink-0 rounded-[9px] object-cover"
      />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-[#1d2433]">Dexera</div>
        <div className="truncate text-[11px] text-[#7a8291]">{m.sidebar_product_tagline()}</div>
      </div>
      {!isMobile ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={m.sidebar_collapse()}
          onClick={() => setOpen(false)}
          className="size-[18px] text-[#606977] hover:bg-white hover:text-[#252c39]"
        >
          <PanelLeftClose aria-hidden="true" className="size-[18px]" />
        </Button>
      ) : null}
    </motion.div>
  );
}

function MarketSearch() {
  const { isMobile, setOpen, setOpenMobile, state } = useSidebar();
  const inputRef = useRef<HTMLInputElement>(null);
  const expanded = isMobile || state === "expanded";

  const focusSearch = useCallback(() => {
    if (isMobile) setOpenMobile(true);
    else if (state === "collapsed") setOpen(true);
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => inputRef.current?.focus()),
    );
  }, [isMobile, setOpen, setOpenMobile, state]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        focusSearch();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [focusSearch]);

  if (!expanded) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon-lg"
            aria-label={m.sidebar_search_markets()}
            onClick={focusSearch}
            className="size-10 rounded-lg border-[#e1e4e9] bg-white text-[#6f7886] shadow-none"
          >
            <Search aria-hidden="true" className="size-[17px]" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{m.sidebar_search_markets()}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div className="relative mx-2 flex h-[38px] items-center rounded-lg border border-[#e1e4e9] bg-white text-[#7c8594] focus-within:border-[#1463ff] focus-within:ring-2 focus-within:ring-[#1463ff]/20">
      <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 size-4" />
      <SidebarInput
        ref={inputRef}
        type="search"
        aria-label={m.sidebar_search_markets()}
        placeholder={m.sidebar_search_markets()}
        className="h-full border-0 bg-transparent pl-[34px] pr-12 text-[13px] text-[#252c39] shadow-none placeholder:text-[#9299a5] focus-visible:ring-0"
      />
      <span className="pointer-events-none absolute right-2 rounded-[5px] bg-[#f1f3f6] px-[5px] py-0.5 text-[10px] font-medium text-[#707987]">
        ⌘K
      </span>
    </div>
  );
}

function UtilityButton({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        tooltip={label}
        aria-label={label}
        className="h-7 rounded-md px-2 text-[13px] font-normal text-[#606977] hover:bg-white hover:text-[#252c39] group-data-[collapsible=icon]:h-9! group-data-[collapsible=icon]:w-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:p-0!"
      >
        <Icon
          aria-hidden="true"
          className="size-4 text-[#737c89] group-data-[collapsible=icon]:size-[18px]"
          strokeWidth={1.8}
        />
        <AnimatedLabel>{label}</AnimatedLabel>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function SidebarUtilities() {
  const { user, refresh } = useAccess();
  const location = useLocation();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const result = await authClient.signOut();
      if (!result.error) await refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <SidebarMenu className="gap-0.5">
      {user?.role === "admin" ? (
        <SidebarMenuItem>
          <SidebarMenuButton
            asChild
            isActive={location.pathname === "/app/admin"}
            tooltip={m.sidebar_access_admin()}
            aria-label={m.sidebar_access_admin()}
            className="h-7 rounded-md px-2 text-[13px] font-normal text-[#606977] hover:bg-white hover:text-[#252c39] data-[active=true]:bg-white data-[active=true]:font-medium data-[active=true]:text-[#252c39] group-data-[collapsible=icon]:h-9! group-data-[collapsible=icon]:w-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:p-0!"
          >
            <Link
              to="/app/admin"
              aria-current={location.pathname === "/app/admin" ? "page" : undefined}
            >
              <ShieldCheck
                aria-hidden="true"
                className="size-4 text-[#737c89] group-data-[collapsible=icon]:size-[18px]"
              />
              <AnimatedLabel>{m.sidebar_access_admin()}</AnimatedLabel>
            </Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      <UtilityButton icon={CircleHelp} label={m.sidebar_help_center()} />
      <UtilityButton icon={Settings} label={m.sidebar_settings()} />
      <SidebarMenuItem>
        <SidebarMenuButton
          type="button"
          tooltip={m.common_sign_out()}
          aria-label={m.common_sign_out()}
          disabled={signingOut}
          aria-busy={signingOut || undefined}
          onClick={() => void signOut()}
          className="h-7 rounded-md px-2 text-[13px] font-normal text-[#606977] hover:bg-white hover:text-[#252c39] group-data-[collapsible=icon]:h-9! group-data-[collapsible=icon]:w-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:rounded-lg group-data-[collapsible=icon]:p-0!"
        >
          <LogOut
            aria-hidden="true"
            className="size-4 text-[#737c89] group-data-[collapsible=icon]:size-[18px]"
            strokeWidth={1.8}
          />
          <AnimatedLabel>{m.common_sign_out()}</AnimatedLabel>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function WorkspaceSidebar() {
  const location = useLocation();
  const { isMobile, state } = useSidebar();
  const expanded = isMobile || state === "expanded";
  const discover: SidebarDestination[] = [
    { icon: Activity, label: m.sidebar_market_pulse() },
    { icon: Flame, label: m.sidebar_trending_now(), badge: "24" },
    { icon: Newspaper, label: m.sidebar_market_news() },
  ];
  const track: SidebarDestination[] = [
    { icon: Star, label: m.sidebar_watchlists(), badge: "12" },
    { icon: Bell, label: m.sidebar_price_alerts(), badge: "4" },
    { icon: MailOpen, label: m.sidebar_daily_briefing() },
  ];
  const markets: SidebarDestination[] = [
    { icon: ChartCandlestick, label: m.sidebar_stocks() },
    { icon: Bitcoin, label: m.sidebar_crypto() },
    { icon: Landmark, label: m.sidebar_forex() },
    { icon: Gem, label: m.sidebar_commodities() },
  ];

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
          <nav
            aria-label={m.sidebar_markets_navigation()}
            className={cn("flex flex-col", expanded ? "px-2" : "items-center gap-1 px-4")}
          >
            {expanded ? <SectionHeading>{m.sidebar_discover()}</SectionHeading> : null}
            <SidebarMenu className="gap-0 group-data-[collapsible=icon]:gap-1">
              {discover.map((destination, index) => (
                <SidebarDestinationButton
                  key={destination.label}
                  destination={destination}
                  active={index === 0 && location.pathname === "/app"}
                />
              ))}
            </SidebarMenu>
            <NavigationDivider />
            {expanded ? <SectionHeading>{m.sidebar_track()}</SectionHeading> : null}
            <SidebarMenu className="gap-0 group-data-[collapsible=icon]:gap-1">
              {track.map((destination) => (
                <SidebarDestinationButton key={destination.label} destination={destination} />
              ))}
            </SidebarMenu>
            <NavigationDivider />
            {expanded ? <SectionHeading chevron>{m.sidebar_markets()}</SectionHeading> : null}
            <SidebarMenu className="gap-0 group-data-[collapsible=icon]:gap-1">
              {markets.map((destination) => (
                <SidebarDestinationButton key={destination.label} destination={destination} />
              ))}
            </SidebarMenu>
          </nav>
          <SetupProgressCard />
        </SidebarContent>
        <SidebarSeparator className="mx-0 w-full bg-[#e3e6ea]" />
        <SidebarFooter className={cn("gap-0 px-2 pb-2.5 pt-2", !expanded && "items-center px-4")}>
          <SidebarUtilities />
        </SidebarFooter>
      </aside>
    </Sidebar>
  );
}
