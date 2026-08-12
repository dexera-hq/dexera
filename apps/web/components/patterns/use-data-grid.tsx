"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from "@tanstack/react-table";

import type { DataGridColumn } from "@/components/patterns/data-grid-types";
import { Checkbox } from "@/components/ui/checkbox";

interface UseDataGridOptions<TData> {
  data: TData[];
  columns: DataGridColumn<TData>[];
  getRowId: (row: TData) => string;
  filterText: string;
  initialSorting?: SortingState;
  onSelectionChange?: (count: number) => void;
  selectable: boolean;
}

function getSearchValue<TData>(column: DataGridColumn<TData>, row: TData): string {
  if (column.filterValue) {
    return column.filterValue(row);
  }
  const value = column.sortValue?.(row);
  return typeof value === "number" ? value.toString() : (value ?? "");
}

function useDataGrid<TData>({
  data,
  columns,
  getRowId,
  filterText,
  initialSorting,
  onSelectionChange,
  selectable,
}: UseDataGridOptions<TData>) {
  const t = useTranslations("ui.grid");
  const [sorting, setSorting] = React.useState<SortingState>(initialSorting ?? []);
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({});
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});

  const columnDefinitions = React.useMemo<ColumnDef<TData>[]>(
    () => [
      ...(selectable
        ? [
            {
              id: "select",
              enableSorting: false,
              enableHiding: false,
              header: ({ table }) => (
                <Checkbox
                  aria-label={t("selectAll")}
                  checked={table.getIsAllPageRowsSelected()}
                  onCheckedChange={(checked) => {
                    table.toggleAllPageRowsSelected(checked);
                  }}
                />
              ),
              cell: ({ row }) => (
                <Checkbox
                  aria-label={t("selectRow", { instrument: getRowId(row.original) })}
                  checked={row.getIsSelected()}
                  onCheckedChange={(checked) => {
                    row.toggleSelected(checked);
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                />
              ),
            } satisfies ColumnDef<TData>,
          ]
        : []),
      ...columns.map<ColumnDef<TData>>((column) => ({
        id: column.id,
        accessorFn: column.sortValue ?? column.filterValue ?? (() => ""),
        ...(column.compare
          ? {
              sortingFn: (left, right) => column.compare?.(left.original, right.original) ?? 0,
            }
          : {}),
        enableSorting: column.sortable !== false,
        enableHiding: column.hideable !== false,
        header: column.header,
        cell: ({ row }) => column.accessor(row.original),
      })),
    ],
    [columns, getRowId, selectable, t],
  );

  // TanStack Table returns callbacks the React Compiler cannot safely memoize.
  // eslint-disable-next-line react-hooks/incompatible-library -- Callbacks stay local to this hook.
  const table = useReactTable({
    data,
    columns: columnDefinitions,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    globalFilterFn: (row, _columnId, value: string) =>
      columns.some((column) =>
        getSearchValue(column, row.original)
          .toLocaleLowerCase()
          .includes(value.toLocaleLowerCase()),
      ),
    onSortingChange: setSorting,
    onRowSelectionChange: (updater) => {
      setRowSelection((current) => {
        const next = typeof updater === "function" ? updater(current) : updater;
        onSelectionChange?.(Object.values(next).filter(Boolean).length);
        return next;
      });
    },
    onColumnVisibilityChange: setColumnVisibility,
    state: { sorting, rowSelection, columnVisibility, globalFilter: filterText },
    initialState: { pagination: { pageSize: 6 } },
    enableRowSelection: selectable,
  });

  return { table, selectionCount: Object.keys(rowSelection).length };
}

export { useDataGrid };
