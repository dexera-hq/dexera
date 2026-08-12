import type * as React from "react";

type DataGridScenario =
  "ready" | "loading" | "empty" | "error" | "stale" | "partial" | "unavailable" | "insufficient";

type DataGridDensity = "compact" | "comfortable";

interface DataGridColumn<TData> {
  id: string;
  header: string;
  accessor: (row: TData) => React.ReactNode;
  sortValue?: (row: TData) => string | number;
  compare?: (left: TData, right: TData) => number;
  filterValue?: (row: TData) => string;
  hideable?: boolean;
  sortable?: boolean;
  align?: "start" | "end";
}

interface DataGridProps<TData> {
  ariaLabel: string;
  data: TData[];
  columns: DataGridColumn<TData>[];
  getRowId: (row: TData) => string;
  filterText?: string;
  density?: DataGridDensity;
  scenario?: DataGridScenario;
  initialSorting?: { id: string; desc: boolean }[];
  onRowActivate?: (row: TData) => void;
  onSelectionChange?: (count: number) => void;
  selectable?: boolean;
}

export type { DataGridColumn, DataGridDensity, DataGridProps, DataGridScenario };
