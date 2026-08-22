import { Search } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { SidebarInput, useSidebar } from "@/components/ui/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { m } from "@/lib/i18n";

import { sidebarTransition, useSidebarExpanded } from "./sidebar-motion";

export function MarketSearch() {
  const { isMobile, setOpen, setOpenMobile, state } = useSidebar();
  const inputRef = useRef<HTMLInputElement>(null);
  const reduceMotion = useReducedMotion();
  const expanded = useSidebarExpanded();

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

  return (
    <AnimatePresence initial={false} mode="popLayout">
      {expanded ? (
        <motion.div
          key="expanded-search"
          className="relative mx-2 flex h-[38px] items-center rounded-lg border border-[#e1e4e9] bg-white text-[#7c8594] focus-within:border-[#1463ff] focus-within:ring-2 focus-within:ring-[#1463ff]/20"
          initial={reduceMotion ? false : { opacity: 0, scaleX: 0.92 }}
          animate={{ opacity: 1, scaleX: 1 }}
          exit={{ opacity: 0, scaleX: 0.92 }}
          transition={sidebarTransition(reduceMotion, 0.18)}
          style={{ transformOrigin: "left center" }}
        >
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 size-[17px]"
          />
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
        </motion.div>
      ) : (
        <motion.div
          key="collapsed-search"
          className="flex w-full justify-center"
          initial={reduceMotion ? false : { opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={sidebarTransition(reduceMotion, 0.14)}
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon-lg"
                aria-label={m.sidebar_search_markets()}
                onClick={focusSearch}
                className="mx-auto size-10 rounded-lg border-[#e1e4e9] bg-white text-[#6f7886] shadow-none"
              >
                <Search aria-hidden="true" className="size-[17px]" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{m.sidebar_search_markets()}</TooltipContent>
          </Tooltip>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
