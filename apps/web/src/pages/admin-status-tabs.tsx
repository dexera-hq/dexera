import { LayoutGroup, motion } from "motion/react";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { m } from "@/lib/i18n";

import { statusFilterLabel } from "./admin-action-labels";
import { parseStatusFilter, primaryStatuses, type StatusFilter } from "./admin-types";

export function AdminStatusTabs({
  status,
  setStatus,
}: {
  status: StatusFilter;
  setStatus: (status: StatusFilter) => void;
}) {
  return (
    <LayoutGroup id="admin-waitlist-status-tabs">
      <ToggleGroup
        type="single"
        value={primaryStatuses.includes(status) ? status : ""}
        onValueChange={(value) => {
          const nextStatus = parseStatusFilter(value);
          if (nextStatus && primaryStatuses.includes(nextStatus)) setStatus(nextStatus);
        }}
        aria-label={m.common_status()}
        className="h-[38px] gap-0.5 rounded-[9px] bg-[var(--waitlist-muted)] p-[3px]"
      >
        {primaryStatuses.map((item) => (
          <ToggleGroupItem
            key={item}
            value={item}
            className="group/status relative h-8 min-w-16 overflow-visible rounded-[6px] bg-transparent px-3 text-xs text-[var(--waitlist-label)] shadow-none hover:bg-transparent focus:z-0 focus-visible:z-0 data-[spacing=0]:rounded-[6px] data-[state=on]:bg-transparent data-[state=on]:text-[var(--waitlist-strong)] data-[state=on]:shadow-none"
          >
            <span
              aria-hidden="true"
              className="absolute inset-0 z-0 rounded-[6px] bg-background/70 opacity-0 transition-opacity duration-150 group-hover/status:opacity-100 group-data-[state=on]/status:opacity-0"
            />
            {status === item ? (
              <motion.span
                layoutId="active-status"
                aria-hidden="true"
                className="absolute inset-0 z-0 rounded-[6px] bg-background shadow-xs"
                transition={{ type: "spring", stiffness: 340, damping: 28, mass: 0.8 }}
              />
            ) : null}
            <span className="relative z-10">{statusFilterLabel(item, true)}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </LayoutGroup>
  );
}
