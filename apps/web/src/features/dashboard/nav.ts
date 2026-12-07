import type { PlatformRole } from "@dexera/api-client";
import {
  ChartCandlestickIcon,
  News01Icon,
  PieChartIcon,
  UserShield01Icon,
} from "@hugeicons/core-free-icons";
import type { Route } from "next";
import { ROUTES } from "@/lib/routes";

export type NavItem = {
  href: Route;
  label: string;
  icon: typeof ChartCandlestickIcon;
};

/** Dashboard sections, in sidebar order. Add an entry when its page exists. */
export const NAV_ITEMS = [
  { href: ROUTES.terminal, label: "Terminal", icon: ChartCandlestickIcon },
  { href: ROUTES.portfolio, label: "Portfolio", icon: PieChartIcon },
  { href: ROUTES.intelligence, label: "Intelligence", icon: News01Icon },
] as const satisfies readonly [NavItem, ...NavItem[]];

const MODERATION: NavItem = {
  href: ROUTES.moderation,
  label: "Moderation",
  icon: UserShield01Icon,
};

/** The sections someone has: Moderation is the staff's. */
export const navItems = (role: PlatformRole): readonly NavItem[] =>
  role === "member" ? NAV_ITEMS : [...NAV_ITEMS, MODERATION];

/** Where `/dashboard` leads: the first section. */
export const FIRST_SECTION = NAV_ITEMS[0].href;
