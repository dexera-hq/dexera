import type { LucideIcon } from "lucide-react";

import {
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

import { AnimatedLabel, useSidebarExpanded } from "./sidebar-motion";

export type SidebarDestination = {
  badge?: string;
  icon: LucideIcon;
  label: string;
};

function DestinationButton({
  destination,
  active,
}: {
  destination: SidebarDestination;
  active: boolean;
}) {
  const expanded = useSidebarExpanded();
  const Icon = destination.icon;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        type="button"
        isActive={active}
        tooltip={{ children: destination.label }}
        aria-label={destination.label}
        className={cn(
          "rounded-md text-[13px] font-normal text-[#5e6775] hover:bg-white hover:text-[#252c39]",
          "data-[active=true]:border data-[active=true]:border-[#e6e8ec] data-[active=true]:bg-white data-[active=true]:font-medium data-[active=true]:text-[#252c39] data-[active=true]:shadow-[0_1px_2px_#1118270a]",
        )}
      >
        <Icon
          aria-hidden="true"
          className={cn("size-4! text-[#6f7886]", active && "text-[#252c39]")}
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

export function SidebarDestinationMenu({
  destinations,
  activeIndex,
}: {
  destinations: SidebarDestination[];
  activeIndex?: number | undefined;
}) {
  return (
    <SidebarMenu>
      {destinations.map((destination, index) => (
        <DestinationButton
          key={destination.label}
          destination={destination}
          active={index === activeIndex}
        />
      ))}
    </SidebarMenu>
  );
}
