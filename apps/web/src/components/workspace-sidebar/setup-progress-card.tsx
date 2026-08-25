import { Sparkles } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

import { Button } from "@/components/ui/button";
import { m } from "@/lib/i18n";

import { useMotionPreference } from "../motion-provider";
import { useSidebarExpanded } from "./sidebar-motion";

export function SetupProgressCard() {
  const reduceMotion = useMotionPreference();
  const expanded = useSidebarExpanded();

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
              <p className="text-[11px] leading-[1.35] text-[#596170]">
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
                <span className="text-[10px] font-medium text-[#5e6673]">
                  {m.sidebar_setup_step({ step: 2, total: 3 })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-disabled="true"
                  className="h-[27px] px-1 text-[10px] font-medium text-[#5e6673] hover:bg-transparent"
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
