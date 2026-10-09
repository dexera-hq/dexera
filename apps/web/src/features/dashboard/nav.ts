import { ChartCandlestickIcon } from "@hugeicons/core-free-icons";
import type { Route } from "next";

export type NavItem = {
  href: Route;
  label: string;
  icon: typeof ChartCandlestickIcon;
};

/** Dashboard sections, in sidebar order. Add an entry when its page exists. */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/dashboard/terminal", label: "Terminal", icon: ChartCandlestickIcon },
];
