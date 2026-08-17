import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";

import { Checkbox } from "@/components/motion/checkbox";
import { m } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import type { SortState, TableColumn, TableProps } from "./types";

export type { SortDirection, SortState, TableColumn, TableProps } from "./types";

export function Table<T>({
  data,
  columns,
  getRowId,
  selectable = false,
  selectedRowIds: controlledSelection,
  defaultSelectedRowIds = [],
  onSelectionChange,
  sort: controlledSort,
  defaultSort = null,
  onSortChange,
  height = 440,
  onEndReached,
  loading = false,
  emptyState = m.common_no_data(),
  className,
}: TableProps<T>) {
  const [internalSort, setInternalSort] = useState<SortState | null>(defaultSort);
  const [internalSelection, setInternalSelection] = useState(defaultSelectedRowIds);
  const sort = controlledSort === undefined ? internalSort : controlledSort;
  const selectedRowIds = controlledSelection ?? internalSelection;
  const rows = useMemo(() => {
    if (!sort) return data;
    const column = columns.find(({ key }) => key === sort.key);
    if (!column) return data;
    return [...data].sort((left, right) => {
      const a = column.sortValue?.(left) ?? readValue(left, column);
      const b = column.sortValue?.(right) ?? readValue(right, column);
      const result = String(a).localeCompare(String(b), undefined, { numeric: true });
      return sort.direction === "asc" ? result : -result;
    });
  }, [columns, data, sort]);
  const rowIds = rows.map((row, index) => getRowId?.(row, index) ?? String(index));
  const allSelected = rowIds.length > 0 && rowIds.every((id) => selectedRowIds.includes(id));
  const someSelected = !allSelected && rowIds.some((id) => selectedRowIds.includes(id));

  function updateSelection(ids: string[]) {
    if (controlledSelection === undefined) setInternalSelection(ids);
    onSelectionChange?.(ids);
  }

  function toggleSort(column: TableColumn<T>) {
    if (!column.sortable) return;
    const next: SortState | null =
      sort?.key !== column.key
        ? { key: column.key, direction: "asc" }
        : sort.direction === "asc"
          ? { key: column.key, direction: "desc" }
          : null;
    if (controlledSort === undefined) setInternalSort(next);
    onSortChange?.(next);
  }

  return (
    <div
      className={cn("w-full overflow-auto border border-border bg-background text-sm", className)}
      style={{ height }}
      onScroll={(event) => {
        if (!onEndReached || loading) return;
        const target = event.currentTarget;
        if (target.scrollHeight - target.scrollTop - target.clientHeight < 160) onEndReached();
      }}
    >
      <table className="min-w-full border-collapse" style={{ tableLayout: "fixed" }}>
        <colgroup>
          {selectable ? <col style={{ width: "48px" }} /> : null}
          {columns.map((column) => (
            <col key={column.key} style={column.width ? { width: column.width } : {}} />
          ))}
        </colgroup>
        <thead className="sticky top-0 z-10 bg-background">
          <tr className="border-b border-border">
            {selectable ? (
              <th className="h-12 px-4 text-left">
                <Checkbox
                  checked={allSelected}
                  indeterminate={someSelected}
                  onCheckedChange={(checked) =>
                    updateSelection(
                      checked
                        ? [...new Set([...selectedRowIds, ...rowIds])]
                        : selectedRowIds.filter((id) => !rowIds.includes(id)),
                    )
                  }
                  aria-label={m.common_select_visible_rows()}
                />
              </th>
            ) : null}
            {columns.map((column) => (
              <th
                key={column.key}
                className="h-12 px-4 text-left font-mono text-[10px] font-medium tracking-[0.08em] text-muted-foreground"
              >
                <button
                  type="button"
                  disabled={!column.sortable}
                  onClick={() => toggleSort(column)}
                  className="inline-flex items-center gap-1 disabled:cursor-default"
                >
                  {column.header}
                  {sort?.key === column.key ? (
                    sort.direction === "asc" ? (
                      <ArrowUp className="size-3" />
                    ) : (
                      <ArrowDown className="size-3" />
                    )
                  ) : null}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const rowId = getRowId?.(row, index) ?? String(index);
            return (
              <tr
                key={rowId}
                className="border-b border-border/70 transition-colors hover:bg-muted/40"
              >
                {selectable ? (
                  <td className="px-4 py-3">
                    <Checkbox
                      checked={selectedRowIds.includes(rowId)}
                      onCheckedChange={(checked) =>
                        updateSelection(
                          checked
                            ? [...selectedRowIds, rowId]
                            : selectedRowIds.filter((id) => id !== rowId),
                        )
                      }
                      aria-label={`Select row ${index + 1}`}
                    />
                  </td>
                ) : null}
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      "px-4 py-3",
                      column.align === "center" && "text-center",
                      column.align === "right" && "text-right",
                    )}
                  >
                    {column.cell ? column.cell(row) : String(readValue(row, column))}
                  </td>
                ))}
              </tr>
            );
          })}
          {!loading && rows.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length + (selectable ? 1 : 0)}
                className="p-12 text-center text-muted-foreground"
              >
                {emptyState}
              </td>
            </tr>
          ) : null}
          {loading ? (
            <tr>
              <td
                colSpan={columns.length + (selectable ? 1 : 0)}
                className="p-8 text-center font-mono text-[10px] tracking-[0.1em] text-muted-foreground"
              >
                LOADING
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}

function readValue<T>(row: T, column: TableColumn<T>) {
  return (row as Record<string, unknown>)[column.key] ?? "";
}
