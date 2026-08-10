"use client";

import { flexRender, type Table as TableModel } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { useTranslations } from "next-intl";

import type { DataGridColumn, DataGridDensity } from "@/components/patterns/data-grid-types";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

interface DataGridTableProps<TData> {
  table: TableModel<TData>;
  columns: DataGridColumn<TData>[];
  ariaLabel: string;
  density: DataGridDensity;
  getRowId: (row: TData) => string;
  onRowActivate?: (row: TData) => void;
}

const interactiveSelector =
  'a, button, input, select, textarea, [contenteditable="true"], [role="button"], [role="checkbox"], [role="link"], [role="menuitem"], [role="switch"]';

function isInteractiveTarget(target: EventTarget | null) {
  return target instanceof Element && target.closest(interactiveSelector) !== null;
}

function DataGridTable<TData>({
  table,
  columns,
  ariaLabel,
  density,
  getRowId,
  onRowActivate,
}: DataGridTableProps<TData>) {
  const t = useTranslations("ui.grid");
  return (
    <Table aria-label={ariaLabel}>
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id} className="hover:bg-transparent">
            {headerGroup.headers.map((header) => {
              const sorted = header.column.getIsSorted();
              const align = columns.find((column) => column.id === header.column.id)?.align;
              return (
                <TableHead
                  key={header.id}
                  aria-sort={getAriaSort(header.column.getCanSort(), sorted)}
                  className={cn(
                    "h-9 bg-muted/45 px-3 text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase",
                    header.id === "select" && "w-10 px-3",
                    align === "end" && "text-right",
                  )}
                >
                  {header.isPlaceholder ? null : header.column.getCanSort() ? (
                    <button
                      type="button"
                      onClick={header.column.getToggleSortingHandler()}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/30",
                        align === "end" && "ml-auto",
                      )}
                      aria-label={t("sortBy", { column: String(header.column.columnDef.header) })}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                      <SortIcon sorted={sorted} />
                    </button>
                  ) : (
                    flexRender(header.column.columnDef.header, header.getContext())
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow
            key={row.id}
            data-state={row.getIsSelected() ? "selected" : undefined}
            tabIndex={onRowActivate ? 0 : undefined}
            aria-label={
              onRowActivate ? t("openDetails", { instrument: getRowId(row.original) }) : undefined
            }
            onClick={(event) => {
              if (!isInteractiveTarget(event.target)) {
                onRowActivate?.(row.original);
              }
            }}
            onKeyDown={(event) => {
              if (
                !isInteractiveTarget(event.target) &&
                onRowActivate &&
                (event.key === "Enter" || event.key === " ")
              ) {
                event.preventDefault();
                onRowActivate(row.original);
              }
            }}
            className={cn(
              "focus-visible:bg-accent/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 focus-visible:outline-none",
              onRowActivate && "cursor-pointer",
              density === "compact" ? "h-10" : "h-12",
            )}
          >
            {row.getVisibleCells().map((cell) => {
              const align = columns.find((column) => column.id === cell.column.id)?.align;
              return (
                <TableCell
                  key={cell.id}
                  className={cn(
                    "px-3 py-1.5 text-xs",
                    cell.column.id === "select" && "w-10",
                    align === "end" && "text-right",
                  )}
                >
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              );
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function getAriaSort(canSort: boolean, sorted: false | "asc" | "desc") {
  if (!canSort) {
    return undefined;
  }
  if (sorted === "asc") {
    return "ascending" as const;
  }
  if (sorted === "desc") {
    return "descending" as const;
  }
  return "none" as const;
}

function SortIcon({ sorted }: { sorted: false | "asc" | "desc" }) {
  if (sorted === "asc") {
    return <ArrowUp aria-hidden="true" className="size-3" />;
  }
  if (sorted === "desc") {
    return <ArrowDown aria-hidden="true" className="size-3" />;
  }
  return <ChevronsUpDown aria-hidden="true" className="size-3 opacity-50" />;
}

export { DataGridTable };
