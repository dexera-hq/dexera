"use client";

import type { Table } from "@tanstack/react-table";
import { Columns3 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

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
import { formatInteger } from "@/i18n/format";

function DataGridFooter<TData>({
  table,
  selectionCount,
  selectable,
}: {
  table: Table<TData>;
  selectionCount: number;
  selectable: boolean;
}) {
  const t = useTranslations("ui.grid");
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-2 border-t bg-card px-3 py-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
      <span aria-live="polite">
        {selectable
          ? t("selection", {
              selected: formatInteger(locale, selectionCount),
              pairs: formatInteger(locale, table.getFilteredRowModel().rows.length),
            })
          : t("pairs", { pairs: formatInteger(locale, table.getFilteredRowModel().rows.length) })}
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
          {t("previous")}
        </Button>
        <span className="numeric min-w-12 text-center text-foreground">
          {formatInteger(locale, table.getState().pagination.pageIndex + 1)}/
          {formatInteger(locale, table.getPageCount())}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={!table.getCanNextPage()}
          onClick={() => {
            table.nextPage();
          }}
        >
          {t("next")}
        </Button>
      </div>
    </div>
  );
}

function ColumnVisibilityMenu<TData>({ table }: { table: Table<TData> }) {
  const t = useTranslations("ui.grid");
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" size="sm" />}>
        <Columns3 aria-hidden="true" />
        {t("columns")}
      </MenuTrigger>
      <MenuContent align="end">
        <MenuGroup>
          <MenuLabel>{t("visibleColumns")}</MenuLabel>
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
