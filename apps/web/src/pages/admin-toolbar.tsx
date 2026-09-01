import CheckIcon from "@hugeicons/core-free-icons/CheckIcon";
import ListFilterIcon from "@hugeicons/core-free-icons/ListFilterIcon";
import Search01Icon from "@hugeicons/core-free-icons/Search01Icon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";

import { Button } from "@/components/beui/button";
import { Input } from "@/components/beui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/beui/popover";
import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { statusFilterLabel } from "./admin-action-labels";
import { AdminBulkActionsMenu } from "./admin-bulk-actions-menu";
import { AdminStatusTabs } from "./admin-status-tabs";
import {
  type AdminBulkAction,
  allStatuses,
  type StatusFilter,
  type WaitlistRow,
} from "./admin-types";

export function AdminToolbar({
  status,
  setStatus,
  search,
  setSearch,
  selectedRows,
  bulkAction,
  busyIds,
}: {
  status: StatusFilter;
  setStatus: (status: StatusFilter) => void;
  search: string;
  setSearch: (search: string) => void;
  selectedRows: WaitlistRow[];
  bulkAction: AdminBulkAction;
  busyIds: Set<string>;
}) {
  return (
    <section className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
      <div className="overflow-x-auto pb-1 xl:pb-0">
        <AdminStatusTabs status={status} setStatus={setStatus} />
      </div>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <Input
          aria-label={m.admin_search_label()}
          placeholder={m.admin_search_placeholder()}
          value={search}
          onChange={setSearch}
          leftIcon={<HugeiconsIcon icon={Search01Icon} />}
          className="w-full sm:w-64"
        />
        <StatusMenu status={status} setStatus={setStatus} />
        <AdminBulkActionsMenu
          selectedRows={selectedRows}
          bulkAction={bulkAction}
          busyIds={busyIds}
        />
      </div>
    </section>
  );
}

function StatusMenu({
  status,
  setStatus,
}: {
  status: StatusFilter;
  setStatus: (status: StatusFilter) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen} side="bottom" align="end">
      <PopoverTrigger>
        <Button type="button" variant="outline">
          <HugeiconsIcon icon={ListFilterIcon} className="size-4" />
          {m.common_status()}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="min-w-52 p-2">
        <div role="menu" aria-label={m.common_status()} className="space-y-1">
          {allStatuses.map((item) => (
            <button
              key={item}
              type="button"
              role="menuitemradio"
              aria-checked={status === item}
              onClick={() => {
                setStatus(item);
                setOpen(false);
              }}
              className={cn(
                "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-muted focus-visible:bg-muted",
                status === item && "font-semibold text-foreground",
              )}
            >
              {statusFilterLabel(item)}
              <HugeiconsIcon
                icon={CheckIcon}
                className={cn("size-4", status !== item && "opacity-0")}
              />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
