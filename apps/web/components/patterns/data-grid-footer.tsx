"use client";

import type { Table } from "@tanstack/react-table";
import { Columns3 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";

function DataGridFooter<TData>({
  table,
  selectionCount,
}: {
  table: Table<TData>;
  selectionCount: number;
}) {
  return (
    <div className="flex flex-col gap-2 border-t bg-card px-3 py-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <span aria-live="polite">
        {selectionCount} selected · {table.getFilteredRowModel().rows.length} pairs
      </span>
      <div className="flex items-center gap-1.5">
        <ColumnVisibilityMenu table={table} />
        <Button
          variant="outline"
          size="sm"
          disabled={!table.getCanPreviousPage()}
          onClick={() => {
            table.previousPage();
          }}
        >
          Previous
        </Button>
        <span className="numeric min-w-12 text-center text-foreground">
          {table.getState().pagination.pageIndex + 1}/{table.getPageCount()}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={!table.getCanNextPage()}
          onClick={() => {
            table.nextPage();
          }}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

function ColumnVisibilityMenu<TData>({ table }: { table: Table<TData> }) {
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" size="sm" />}>
        <Columns3 aria-hidden="true" />
        Columns
      </MenuTrigger>
      <MenuContent align="end">
        <MenuGroup>
          <MenuLabel>Visible columns</MenuLabel>
          <MenuSeparator />
          {table
            .getAllColumns()
            .filter((column) => column.getCanHide())
            .map((column) => (
              <MenuCheckboxItem
                key={column.id}
                checked={column.getIsVisible()}
                onCheckedChange={(checked) => {
                  column.toggleVisibility(checked);
                }}
              >
                {String(column.columnDef.header)}
              </MenuCheckboxItem>
            ))}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

export { DataGridFooter };
