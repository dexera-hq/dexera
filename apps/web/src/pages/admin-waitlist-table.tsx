import { useEffect, useMemo, useRef, useState } from "react";

import { Table, type TableColumn } from "@/components/beui/table";
import { intlLocale, m } from "@/lib/i18n";

import type { AdminAction, SelectionSetter, SortState, WaitlistRow } from "./admin-types";
import {
  AdminWaitlistAccess,
  AdminWaitlistPerson,
  AdminWaitlistSource,
  AdminWaitlistStatus,
} from "./admin-waitlist-columns";
import { AdminWaitlistRowActions } from "./admin-waitlist-row-actions";

export function AdminWaitlistTable({
  rows,
  loading,
  busyIds,
  action,
  selectedIds,
  setSelectedIds,
  sort,
  setSort,
}: {
  rows: WaitlistRow[];
  loading: boolean;
  busyIds: Set<string>;
  action: AdminAction;
  selectedIds: string[];
  setSelectedIds: SelectionSetter;
  sort: SortState;
  setSort: (sort: SortState) => void;
}) {
  const viewportRef = useRef<HTMLElement>(null);
  const [height, setHeight] = useState(240);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !("ResizeObserver" in globalThis)) return;
    const update = () => {
      const measured = Math.floor(viewport.getBoundingClientRect().height);
      if (measured > 0) setHeight(Math.max(200, measured));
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
        sortable: true,
        width: "230px",
        sortValue: (row) => row.email,
        cell: (row) => <AdminWaitlistPerson row={row} />,
      },
      {
        key: "createdAt",
        header: m.admin_joined(),
        sortable: true,
        width: "130px",
        sortValue: (row) => new Date(row.createdAt).getTime(),
        cell: (row) => (
          <span className="text-sm text-[var(--waitlist-date-text)]">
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
        sortable: true,
        width: "135px",
        sortValue: (row) => row.status,
        cell: (row) => <AdminWaitlistStatus row={row} />,
      },
      {
        key: "source",
        header: m.admin_source(),
        sortable: true,
        width: "155px",
        sortValue: (row) => row.source,
        cell: (row) => <AdminWaitlistSource row={row} />,
      },
      {
        key: "access",
        header: m.admin_access(),
        width: "125px",
        cell: (row) => <AdminWaitlistAccess row={row} />,
      },
      {
        key: "actions",
        header: m.common_actions(),
        align: "right",
        width: "88px",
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
      className="min-h-[200px] flex-1 overflow-hidden"
    >
      <Table
        data={rows}
        columns={columns}
        getRowId={(row) => row.id}
        selectable
        leadingGutter={24}
        selectAllLabel={m.common_select_visible_rows()}
        getSelectRowLabel={(index) => m.admin_select_row({ row: index + 1 })}
        selectedRowIds={selectedIds}
        onSelectionChange={(ids) => setSelectedIds(ids)}
        sort={sort}
        onSortChange={(next) =>
          setSort(
            next && isWaitlistSortKey(next.key)
              ? { key: next.key, direction: next.direction }
              : { key: sort.key, direction: "asc" },
          )
        }
        rowHeight={64}
        height={height}
        loading={loading}
        loadingLabel={m.common_loading()}
        emptyState={m.admin_no_entries()}
        className="waitlist-table h-full rounded-none border-0 shadow-none"
      />
    </section>
  );
}

function isWaitlistSortKey(value: string): value is SortState["key"] {
  return value === "email" || value === "createdAt" || value === "status" || value === "source";
}
