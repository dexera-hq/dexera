import { ArrowDown, ArrowUp } from "lucide-react";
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
import { m } from "@/lib/i18n";

import type { AdminAction, AdminColumn, SortState, WaitlistRow } from "./admin-types";
import { useAdminWaitlistColumns } from "./admin-waitlist-columns";

export function AdminWaitlistTable({
  rows,
  loading,
  busyId,
  nextCursor,
  loadMore,
  action,
}: {
  rows: WaitlistRow[];
  loading: boolean;
  busyId: string | null;
  nextCursor: string | null;
  loadMore: (cursor: string) => Promise<void>;
  action: AdminAction;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sort, setSort] = useState<SortState | null>(null);
  const columns = useAdminWaitlistColumns({ action, busyId });
  const sortedRows = useMemo(() => sortRows(rows, columns, sort), [columns, rows, sort]);
  const rowIds = sortedRows.map((row) => row.id);
  const allSelected = rowIds.length > 0 && rowIds.every((id) => selectedIds.includes(id));
  const someSelected = !allSelected && rowIds.some((id) => selectedIds.includes(id));
  const height = Math.min(620, Math.max(360, window.innerHeight - 365));

  function toggleSort(column: AdminColumn) {
    if (!column.sortable) return;
    setSort((current) =>
      current?.key !== column.key
        ? { key: column.key, direction: "asc" }
        : current.direction === "asc"
          ? { key: column.key, direction: "desc" }
          : null,
    );
  }

  return (
    <section className="mt-4 overflow-hidden rounded-lg bg-card text-card-foreground">
      {selectedIds.length ? (
        <p className="border-x border-t px-4 py-3 font-mono text-[10px] tracking-[0.08em] text-muted-foreground">
          {m.common_selected({ count: selectedIds.length }).toUpperCase()}
        </p>
      ) : null}
      <div
        className="overflow-auto rounded-lg border [&>[data-slot=table-container]]:overflow-visible"
        style={{ height }}
        onScroll={(event) => {
          if (!nextCursor || loading) return;
          const target = event.currentTarget;
          if (target.scrollHeight - target.scrollTop - target.clientHeight < 160) {
            void loadMore(nextCursor);
          }
        }}
      >
        <Table className="table-fixed">
          <colgroup>
            <col style={{ width: "48px" }} />
            {columns.map((column) => (
              <col key={column.key} style={column.width ? { width: column.width } : undefined} />
            ))}
          </colgroup>
          <TableHeader className="sticky top-0 z-10 bg-background">
            <TableRow>
              <TableHead className="px-4">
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
                />
              </TableHead>
              {columns.map((column) => (
                <TableHead
                  key={column.key}
                  className="px-4 font-mono text-[10px] tracking-[0.08em] text-muted-foreground"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!column.sortable}
                    onClick={() => toggleSort(column)}
                    className="-ml-3 disabled:opacity-100"
                  >
                    {column.header}
                    {sort?.key === column.key ? (
                      sort.direction === "asc" ? (
                        <ArrowUp className="size-3" />
                      ) : (
                        <ArrowDown className="size-3" />
                      )
                    ) : null}
                  </Button>
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedRows.map((row, index) => (
              <TableRow
                key={row.id}
                data-state={selectedIds.includes(row.id) ? "selected" : undefined}
              >
                <TableCell className="px-4">
                  <Checkbox
                    checked={selectedIds.includes(row.id)}
                    onCheckedChange={(checked) =>
                      setSelectedIds((current) =>
                        checked === true
                          ? [...new Set([...current, row.id])]
                          : current.filter((id) => id !== row.id),
                      )
                    }
                    aria-label={`Select row ${index + 1}`}
                  />
                </TableCell>
                {columns.map((column) => (
                  <TableCell key={column.key} className="px-4 py-3 whitespace-normal">
                    {column.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
            {!loading && sortedRows.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length + 1}
                  className="p-12 text-center text-muted-foreground"
                >
                  {m.admin_no_entries()}
                </TableCell>
              </TableRow>
            ) : null}
            {loading ? (
              <TableRow>
                <TableCell
                  colSpan={columns.length + 1}
                  className="p-8 text-center font-mono text-[10px] tracking-[0.1em] text-muted-foreground"
                >
                  {m.common_loading().toUpperCase()}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

function sortRows(rows: WaitlistRow[], columns: AdminColumn[], sort: SortState | null) {
  if (!sort) return rows;
  const column = columns.find(({ key }) => key === sort.key);
  if (!column) return rows;
  return [...rows].sort((left, right) => {
    const a = column.sortValue?.(left) ?? left[column.key as keyof WaitlistRow];
    const b = column.sortValue?.(right) ?? right[column.key as keyof WaitlistRow];
    const result = String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true });
    return sort.direction === "asc" ? result : -result;
  });
}
