import CalendarDaysIcon from "@hugeicons/core-free-icons/CalendarDaysIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Table, type SortState, type TableColumn } from "@/components/beui/table";
import { intlLocale, m } from "@/lib/i18n";

import type { AdminAction, SelectionSetter, WaitlistRow } from "./admin-types";
import { AdminWaitlistStatus } from "./admin-waitlist-columns";
import { AdminWaitlistRowActions } from "./admin-waitlist-row-actions";

export function AdminWaitlistTable({
  rows,
  loading,
  busyIds,
  nextCursor,
  loadMore,
  action,
  selectedIds,
  setSelectedIds,
}: {
  rows: WaitlistRow[];
  loading: boolean;
  busyIds: Set<string>;
  nextCursor: string | null;
  loadMore: (cursor: string) => Promise<void>;
  action: AdminAction;
  selectedIds: string[];
  setSelectedIds: SelectionSetter;
}) {
  const viewportRef = useRef<HTMLElement>(null);
  const [height, setHeight] = useState(520);
  const [sort, setSort] = useState<SortState | null>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !("ResizeObserver" in globalThis)) return;
    const update = () => {
      const measured = Math.floor(viewport.getBoundingClientRect().height);
      if (measured > 0) setHeight(Math.max(360, measured));
    };
    update();
    const observer = new globalThis.ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const columns = useMemo<TableColumn<WaitlistRow>[]>(
    () => [
      {
        key: "email",
        header: m.admin_person(),
        cell: (row) => <span className="block truncate font-medium">{row.email}</span>,
      },
      {
        key: "createdAt",
        header: m.admin_joined(),
        sortable: true,
        width: "190px",
        sortValue: (row) => new Date(row.createdAt).getTime(),
        cell: (row) => (
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <HugeiconsIcon icon={CalendarDaysIcon} className="size-4" />
            {new Date(row.createdAt).toLocaleDateString(intlLocale(), {
              year: "numeric",
              month: "short",
              day: "numeric",
            })}
          </span>
        ),
      },
      {
        key: "status",
        header: m.common_status(),
        width: "190px",
        cell: (row) => <AdminWaitlistStatus row={row} />,
      },
      {
        key: "actions",
        header: m.common_actions(),
        align: "center",
        width: "96px",
        cell: (row) => (
          <AdminWaitlistRowActions row={row} busy={busyIds.has(row.id)} action={action} />
        ),
      },
    ],
    [action, busyIds],
  );

  return (
    <section
      ref={viewportRef}
      aria-label={m.admin_waitlist_table()}
      className="min-h-[360px] flex-1 overflow-hidden rounded-3xl"
    >
      <Table
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        selectable
        selectAllLabel={m.common_select_visible_rows()}
        getSelectRowLabel={(index) => m.admin_select_row({ row: index + 1 })}
        selectedRowIds={selectedIds}
        onSelectionChange={(ids) => setSelectedIds(ids)}
        sort={sort}
        onSortChange={setSort}
        rowHeight={56}
        height={height}
        loading={loading}
        loadingLabel={m.common_loading()}
        emptyState={m.admin_no_entries()}
        {...(nextCursor && !loading ? { onEndReached: () => void loadMore(nextCursor) } : {})}
        className="h-full rounded-3xl shadow-sm"
      />
    </section>
  );
}
