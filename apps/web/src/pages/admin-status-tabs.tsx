import { Tabs, TabsList, TabsTrigger } from "@/components/beui/tabs";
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
    <div aria-label={m.common_status()}>
      <Tabs
        value={status}
        onValueChange={(value) => {
          const nextStatus = parseStatusFilter(value);
          if (nextStatus && primaryStatuses.includes(nextStatus)) setStatus(nextStatus);
        }}
        variant="underline"
      >
        <TabsList className="min-w-full gap-3 border-b-0 bg-transparent">
          {primaryStatuses.map((item) => (
            <TabsTrigger
              key={item}
              value={item}
              className="min-h-10 px-1.5 pb-3 text-xs sm:px-2.5 sm:text-sm"
              indicatorClassName="h-0.5"
            >
              {statusFilterLabel(item, true)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  );
}
