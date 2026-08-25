import { ListFilter, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { m } from "@/lib/i18n";

import { statusFilterLabel } from "./admin-action-labels";
import { AdminBulkActionsMenu } from "./admin-bulk-actions-menu";
import { AdminStatusTabs } from "./admin-status-tabs";
import {
  type AdminBulkAction,
  allStatuses,
  parseStatusFilter,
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
    <section className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="overflow-x-auto pb-1 lg:pb-0">
        <AdminStatusTabs status={status} setStatus={setStatus} />
      </div>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <InputGroup className="h-[38px] w-full rounded-[6px] border-[var(--waitlist-input-border)] bg-background shadow-none sm:w-[238px]">
          <InputGroupAddon>
            <Search className="text-[var(--waitlist-subtle)]" />
          </InputGroupAddon>
          <InputGroupInput
            aria-label={m.admin_search_label()}
            placeholder={m.admin_search_placeholder()}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="text-sm placeholder:text-[var(--waitlist-subtle)]"
          />
        </InputGroup>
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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="h-[38px] rounded-[6px] border-[var(--waitlist-input-border)] px-[13px] text-[var(--waitlist-button-text)] shadow-xs"
        >
          <ListFilter className="text-[var(--waitlist-button-icon)]" />
          {m.common_status()}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuRadioGroup
          value={status}
          onValueChange={(value) => {
            const nextStatus = parseStatusFilter(value);
            if (nextStatus) setStatus(nextStatus);
          }}
        >
          {allStatuses.map((item) => (
            <DropdownMenuRadioItem key={item} value={item}>
              {statusFilterLabel(item)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
