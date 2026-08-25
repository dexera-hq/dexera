import { ChevronDown } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from "@/components/ui/sidebar";
import { m } from "@/lib/i18n";

import { useMotionPreference } from "../motion-provider";
import { SidebarDestinationMenu, type SidebarDestination } from "./sidebar-destination-menu";
import { useSidebarExpanded } from "./sidebar-motion";
import { NavigationDivider, sectionHeadingClass } from "./sidebar-navigation-section";

export function CollapsibleMarketsSection({
  destinations,
}: {
  destinations: SidebarDestination[];
}) {
  const expanded = useSidebarExpanded();
  const reduceMotion = useMotionPreference();
  const [open, setOpen] = useState(true);
  const visible = expanded ? open : true;

  return (
    <Collapsible asChild open={visible} onOpenChange={setOpen} className="group/collapsible">
      <SidebarGroup className="p-0">
        <NavigationDivider />
        <SidebarGroupLabel asChild className={sectionHeadingClass}>
          <CollapsibleTrigger
            type="button"
            aria-label={open ? m.sidebar_collapse_markets() : m.sidebar_expand_markets()}
          >
            <span>{m.sidebar_markets()}</span>
            <ChevronDown
              aria-hidden="true"
              className="ml-auto size-3.5 text-[#929aa7] transition-transform duration-200 group-data-[state=closed]/collapsible:-rotate-90 motion-reduce:duration-0"
            />
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <SidebarGroupContent>
          <CollapsibleContent forceMount aria-hidden={!visible} inert={!visible}>
            <AnimatePresence initial={false}>
              {visible ? (
                <motion.div
                  key="market-destinations"
                  className="overflow-hidden"
                  initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                  transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
                >
                  <SidebarDestinationMenu destinations={destinations} />
                </motion.div>
              ) : null}
            </AnimatePresence>
          </CollapsibleContent>
        </SidebarGroupContent>
      </SidebarGroup>
    </Collapsible>
  );
}
