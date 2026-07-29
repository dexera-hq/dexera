"use client";

import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from "@tanstack/react-table";
import { useState } from "react";
import marketSnapshot from "../../../../fixtures/provider/v1/market-snapshot.json";
import { StatusBadge } from "@/components/patterns/status-badge";

const FRESHNESS_STATES = ["fresh", "delayed", "stale", "unavailable", "market_closed"] as const;
type Freshness = (typeof FRESHNESS_STATES)[number];

interface MarketRow {
  instrument: string;
  price: string;
  observedAt: string;
  sourceId: string;
  licensingState: string;
  freshness: Freshness;
}

function isFreshness(value: string): value is Freshness {
  return FRESHNESS_STATES.some((freshness) => freshness === value);
}

const fixtureFreshness = marketSnapshot.freshness;
if (!isFreshness(fixtureFreshness)) {
  throw new Error("The market snapshot fixture has an unsupported freshness state");
}

const data: MarketRow[] = [
  {
    instrument: marketSnapshot.instrument,
    price: marketSnapshot.price,
    observedAt: marketSnapshot.observed_at,
    sourceId: marketSnapshot.source_id,
    licensingState: marketSnapshot.licensing_state,
    freshness: fixtureFreshness,
  },
];

const columnHelper = createColumnHelper<MarketRow>();
const columns = [
  columnHelper.accessor("instrument", { header: "Instrument" }),
  columnHelper.accessor("price", {
    header: "Fixture price",
    cell: ({ getValue }) => <span className="numeric">{getValue()}</span>,
  }),
  columnHelper.accessor("observedAt", {
    header: "Observed at",
    cell: ({ getValue }) => (
      <time className="numeric" dateTime={getValue()}>
        {getValue()}
      </time>
    ),
  }),
  columnHelper.accessor((row) => `${row.licensingState} · ${row.sourceId}`, {
    id: "provenance",
    header: "Provenance",
    enableSorting: false,
    cell: ({ getValue }) => <span className="numeric">{getValue()}</span>,
  }),
  columnHelper.accessor("freshness", {
    header: "Recorded state",
    enableSorting: false,
    cell: ({ getValue }) => <StatusBadge status={getValue()} />,
  }),
];

function getAriaSort(direction: false | "asc" | "desc") {
  if (direction === "asc") {
    return "ascending" as const;
  }
  if (direction === "desc") {
    return "descending" as const;
  }
  return "none" as const;
}

export function MarketTable() {
  const [sorting, setSorting] = useState<SortingState>([]);
  // TanStack Table returns callbacks the React Compiler cannot safely memoize.
  // eslint-disable-next-line react-hooks/incompatible-library -- This component does not pass them to memoized children.
  const table = useReactTable({
    columns,
    data,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    onSortingChange: setSorting,
    state: { sorting },
  });

  return (
    <div className="table-scroll">
      <table className="data-table">
        <caption className="sr-only">
          Licensed-safe deterministic market snapshot fixtures with observation time and provenance
        </caption>
        <thead>
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id}>
              {group.headers.map((header) => {
                const sortDirection = header.column.getIsSorted();
                const headerCopy = String(header.column.columnDef.header);
                return (
                  <th
                    aria-sort={header.column.getCanSort() ? getAriaSort(sortDirection) : undefined}
                    key={header.id}
                  >
                    {header.column.getCanSort() ? (
                      <button
                        aria-label={`Sort by ${headerCopy}`}
                        onClick={header.column.getToggleSortingHandler()}
                        type="button"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sortDirection === "asc" ? " ↑" : sortDirection === "desc" ? " ↓" : ""}
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id}>
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id}>{flexRender(cell.column.columnDef.cell, cell.getContext())}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
