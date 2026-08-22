import { PanelLeftClose } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { m } from "@/lib/i18n";

import { useSidebarExpanded } from "./sidebar-motion";

export function SidebarAccount() {
  const { isMobile, setOpen } = useSidebar();
  const reduceMotion = useReducedMotion();
  const expanded = useSidebarExpanded();

  if (!expanded) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={m.sidebar_expand()}
            onClick={() => setOpen(true)}
            className="mx-auto h-12 w-14 p-0 hover:bg-transparent"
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
