"use client";

import { SlidersHorizontal } from "lucide-react";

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
  onRowActivate,
  onSelectionChange,
}: DataGridProps<TData>) {
  const { table, selectionCount } = useDataGrid({
    data,
    columns,
    getRowId,
    filterText,
    onSelectionChange,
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
      <DataGridFooter table={table} selectionCount={selectionCount} />
    </div>
  );
}

function ScenarioNotice({ scenario }: { scenario: DataGridScenario }) {
  if (scenario !== "stale" && scenario !== "partial") {
    return null;
  }

  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b bg-warning px-3 py-2 text-xs text-warning-foreground"
    >
      <SlidersHorizontal aria-hidden="true" className="size-3.5" />
      {scenario === "stale"
        ? "This scenario uses observations outside the freshness threshold."
        : "This scenario has partial evidence coverage; confidence is intentionally limited."}
    </div>
  );
}

export { DataGrid };
export type { DataGridColumn, DataGridDensity, DataGridProps, DataGridScenario };
