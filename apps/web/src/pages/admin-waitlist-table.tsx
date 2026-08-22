import { ArrowDown, ArrowUp, CalendarDays, ChevronsUpDown } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { intlLocale, m } from "@/lib/i18n";

import type { AdminAction, SelectionSetter, SortState, WaitlistRow } from "./admin-types";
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
  const [sort, setSort] = useState<SortState | null>(null);
  const sortedRows = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const rowIds = sortedRows.map((row) => row.id);
  const allSelected = rowIds.length > 0 && rowIds.every((id) => selectedIds.includes(id));
  const someSelected = !allSelected && rowIds.some((id) => selectedIds.includes(id));

  function toggleSort() {
    setSort((current) =>
      !current
        ? { key: "createdAt", direction: "asc" }
        : current.direction === "asc"
          ? { key: "createdAt", direction: "desc" }
          : null,
    );
  }

  return (
    <section
      aria-label={m.admin_waitlist_table()}
      className="min-h-[360px] flex-1 overflow-hidden bg-background"
    >
      <div
        className="h-full min-h-[360px] overflow-auto [&>[data-slot=table-container]]:overflow-visible"
        onScroll={(event) => {
          if (!nextCursor || loading) return;
          const target = event.currentTarget;
          if (target.scrollHeight - target.scrollTop - target.clientHeight < 160) {
            void loadMore(nextCursor);
          }
        }}
      >
        <Table className="waitlist-table min-w-[760px] table-fixed border-separate border-spacing-0">
          <colgroup>
            <col />
            <col className="w-[190px]" />
            <col className="w-[190px]" />
            <col className="w-20" />
          </colgroup>
          <TableHeader className="sticky top-0 z-10 bg-background [&_tr]:border-0">
            <TableRow className="h-9 bg-[var(--waitlist-muted)] hover:bg-[var(--waitlist-muted)]">
              <TableHead className="h-9 rounded-tl-[9px] px-4 font-normal text-[var(--waitlist-subtle)]">
                <div className="flex items-center gap-2">
                  <Checkbox
                    checked={someSelected ? "indeterminate" : allSelected}
                    onCheckedChange={(checked) =>
                      setSelectedIds((current) =>
                        checked === true
                          ? [...new Set([...current, ...rowIds])]
                          : current.filter((id) => !rowIds.includes(id)),
                      )
                    }
                    aria-label={m.common_select_visible_rows()}
                    className="border-[var(--waitlist-icon)] shadow-none"
                  />
                  <span className="text-[13px]">{m.admin_person()}</span>
                </div>
              </TableHead>
              <TableHead className="h-9 px-4 font-normal text-[var(--waitlist-subtle)]">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={toggleSort}
                  className="-ml-3 h-8 gap-1.5 px-3 text-[13px] font-normal text-[var(--waitlist-subtle)] hover:bg-transparent hover:text-[var(--waitlist-text)]"
                >
                  {m.admin_joined()}
                  {!sort ? (
                    <ChevronsUpDown className="size-3" />
                  ) : sort.direction === "asc" ? (
                    <ArrowUp className="size-3" />
                  ) : (
                    <ArrowDown className="size-3" />
                  )}
                </Button>
              </TableHead>
              <TableHead className="h-9 px-4 text-[13px] font-normal text-[var(--waitlist-subtle)]">
                {m.common_status()}
              </TableHead>
              <TableHead className="h-9 rounded-tr-[9px] px-3 text-center text-[13px] font-normal text-[var(--waitlist-subtle)]">
                {m.common_actions()}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedRows.map((row, index) => (
              <TableRow
                key={row.id}
                data-state={selectedIds.includes(row.id) ? "selected" : undefined}
                className="waitlist-row h-14 border-0 bg-transparent hover:bg-transparent data-[state=selected]:bg-transparent"
              >
                <TableCell className="px-4 py-0">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Checkbox
                      checked={selectedIds.includes(row.id)}
                      onCheckedChange={(checked) =>
                        setSelectedIds((current) =>
                          checked === true
                            ? [...new Set([...current, row.id])]
                            : current.filter((id) => id !== row.id),
                        )
                      }
                      aria-label={m.admin_select_row({ row: index + 1 })}
                      className="border-[var(--waitlist-icon)] shadow-none data-[state=checked]:border-[var(--waitlist-invited)] data-[state=checked]:bg-[var(--waitlist-invited)]"
                    />
                    <span className="truncate text-sm text-[var(--waitlist-text)]">
                      {row.email}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="px-4 py-0">
                  <span className="inline-flex items-center gap-2.5 text-sm text-[var(--waitlist-date-text)]">
                    <CalendarDays className="size-[17px] text-[var(--waitlist-icon)]" />
                    {new Date(row.createdAt).toLocaleDateString(intlLocale(), {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                </TableCell>
                <TableCell className="px-4 py-0">
                  <AdminWaitlistStatus row={row} />
                </TableCell>
                <TableCell className="px-3 py-0 text-center">
                  <AdminWaitlistRowActions row={row} busy={busyIds.has(row.id)} action={action} />
                </TableCell>
              </TableRow>
            ))}
            {!loading && sortedRows.length === 0 ? (
              <TableRow className="border-0 bg-transparent hover:bg-transparent">
                <TableCell
                  colSpan={4}
                  className="rounded-b-[9px] border-b border-[var(--waitlist-row-border)] bg-background p-12 text-center text-muted-foreground"
                >
                  {m.admin_no_entries()}
                </TableCell>
              </TableRow>
            ) : null}
            {loading ? (
              <TableRow className="border-0 bg-transparent hover:bg-transparent">
                <TableCell
                  colSpan={4}
                  className="rounded-b-[9px] border-b border-[var(--waitlist-row-border)] bg-background p-8 text-center text-muted-foreground"
                >
                  {m.common_loading()}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

function sortRows(rows: WaitlistRow[], sort: SortState | null) {
  if (!sort) return rows;
  return [...rows].sort((left, right) => {
    const result = new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
    return sort.direction === "asc" ? result : -result;
  });
}
