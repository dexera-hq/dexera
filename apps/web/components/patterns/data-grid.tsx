"use client";

import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";

import { DataGridFooter } from "@/components/patterns/data-grid-footer";
import { DataGridTable } from "@/components/patterns/data-grid-table";
import type {
  DataGridColumn,
  DataGridDensity,
  DataGridProps,
  DataGridScenario,
} from "@/components/patterns/data-grid-types";
import { EmptyState, type EmptyStateKind } from "@/components/patterns/empty-state";
import { useDataGrid } from "@/components/patterns/use-data-grid";

const blockingScenario: Partial<Record<DataGridScenario, EmptyStateKind>> = {
  loading: "loading",
  empty: "empty",
  error: "error",
  unavailable: "unavailable",
  insufficient: "insufficient",
};

function DataGrid<TData>({
  ariaLabel,
  data,
  columns,
  getRowId,
  filterText = "",
  density = "compact",
  scenario = "ready",
  initialSorting,
  onRowActivate,
  onSelectionChange,
  selectable = true,
}: DataGridProps<TData>) {
  const { table, selectionCount } = useDataGrid({
    data,
    columns,
    getRowId,
    filterText,
    initialSorting,
    onSelectionChange,
    selectable,
  });

  const blocked = blockingScenario[scenario];
  if (blocked) {
    return <EmptyState kind={blocked} />;
  }
  if (table.getRowModel().rows.length === 0) {
    return <EmptyState kind="empty" />;
  }

  return (
    <div data-pattern="data-grid" data-density={density}>
      <ScenarioNotice scenario={scenario} />
      <DataGridTable
        table={table}
        columns={columns}
        ariaLabel={ariaLabel}
        density={density}
        getRowId={getRowId}
        onRowActivate={onRowActivate}
      />
      <DataGridFooter table={table} selectionCount={selectionCount} selectable={selectable} />
    </div>
  );
}

function ScenarioNotice({ scenario }: { scenario: DataGridScenario }) {
  const t = useTranslations("ui.grid");
  if (scenario !== "stale" && scenario !== "partial") {
    return null;
  }

  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b bg-warning px-3 py-2 text-xs text-warning-foreground"
    >
      <SlidersHorizontal aria-hidden="true" className="size-3.5" />
      {scenario === "stale" ? t("staleNotice") : t("partialNotice")}
    </div>
  );
}

export { DataGrid };
export type { DataGridColumn, DataGridDensity, DataGridProps, DataGridScenario };
