import { PanelLeftClose } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/button";
import { useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { m } from "@/lib/i18n";

import { sidebarTransition, useSidebarExpanded } from "./sidebar-motion";

export function SidebarAccount() {
  const { isMobile, setOpen } = useSidebar();
  const reduceMotion = useReducedMotion();
  const expanded = useSidebarExpanded();

  return (
    <AnimatePresence initial={false} mode="popLayout">
      {expanded ? (
        <motion.div
          key="expanded-account"
          className="mx-2 flex h-12 items-center gap-2.5 px-2"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={sidebarTransition(reduceMotion, 0.2)}
        >
          <motion.img
            {...(reduceMotion ? {} : { layoutId: "dexera-sidebar-logo" })}
            src="/media/dexera-logo-blue.png"
            alt=""
            className="size-[34px] shrink-0 rounded-[9px] object-cover"
            transition={sidebarTransition(reduceMotion, 0.28)}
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
      ) : (
        <motion.div
          key="collapsed-account"
          className="flex h-12 w-full items-center justify-center"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={sidebarTransition(reduceMotion, 0.14)}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                aria-label={m.sidebar_expand()}
                onClick={() => setOpen(true)}
                className="mx-auto h-12 w-14 p-0 hover:bg-transparent"
              >
                <motion.img
                  {...(reduceMotion ? {} : { layoutId: "dexera-sidebar-logo" })}
                  src="/media/dexera-logo-blue.png"
                  alt=""
                  className="size-[34px] rounded-[9px] object-cover"
                  transition={sidebarTransition(reduceMotion, 0.28)}
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{m.sidebar_expand()}</TooltipContent>
          </Tooltip>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
