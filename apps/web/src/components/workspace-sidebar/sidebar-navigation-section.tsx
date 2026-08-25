import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from "@/components/ui/sidebar";

import { SidebarDestinationMenu, type SidebarDestination } from "./sidebar-destination-menu";

export const sectionHeadingClass =
  "h-[25px] rounded-none px-2 text-[11px] font-semibold tracking-[0.4px] text-[#5e6673] group-data-[collapsible=icon]:-mt-[25px]";

export function NavigationDivider() {
  return (
    <div className="flex h-[17px] w-full items-center justify-center group-data-[collapsible=icon]:h-[13px]">
      <div aria-hidden="true" className="h-px w-full bg-[#e3e6ea]" />
    </div>
  );
}

export function SidebarNavigationSection({
  heading,
  destinations,
  divider = false,
  activeIndex,
}: {
  heading: string;
  destinations: SidebarDestination[];
  divider?: boolean;
  activeIndex?: number | undefined;
}) {
  return (
    <SidebarGroup className="p-0">
      {divider ? <NavigationDivider /> : null}
      <SidebarGroupLabel className={sectionHeadingClass}>{heading}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarDestinationMenu destinations={destinations} activeIndex={activeIndex} />
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
