import { ChartCandlestickIcon, PieChartIcon } from "@hugeicons/core-free-icons";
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
] as const satisfies readonly [NavItem, ...NavItem[]];

/** Where `/dashboard` leads: the first section. */
export const FIRST_SECTION = NAV_ITEMS[0].href;
