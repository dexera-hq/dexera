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
        value={primaryStatuses.includes(status) ? status : ""}
        onValueChange={(value) => {
          const nextStatus = parseStatusFilter(value);
          if (nextStatus && primaryStatuses.includes(nextStatus)) setStatus(nextStatus);
        }}
        variant="pill"
      >
        <TabsList className="bg-muted/70">
          {primaryStatuses.map((item) => (
            <TabsTrigger key={item} value={item}>
              {statusFilterLabel(item, true)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  );
}
