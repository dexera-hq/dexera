"use client";

import * as React from "react";
import { MoreHorizontal } from "lucide-react";

import type { DataGridColumn } from "@/components/patterns/data-grid";
import type { FxRow } from "@/components/patterns/fx-explorer-data";
import { StatusBadge } from "@/components/patterns/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

function RowActions({ row, onOpen }: { row: FxRow; onOpen: (row: FxRow) => void }) {
  const { toast } = useToast();

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${row.instrument}`} />
        }
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <MoreHorizontal />
      </MenuTrigger>
      <MenuContent align="end">
        <MenuGroup>
          <MenuLabel>{row.instrument}</MenuLabel>
          <MenuSeparator />
          <MenuItem
            onClick={() => {
              onOpen(row);
            }}
          >
            Inspect evidence
          </MenuItem>
          <MenuItem
            onClick={() =>
              toast({
                title: `${row.instrument} added to watchlist`,
                description: "Saved locally for this deterministic preview.",
                tone: "success",
              })
            }
          >
            Add to watchlist
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

function useFxMarketColumns(onOpen: (row: FxRow) => void): DataGridColumn<FxRow>[] {
  return React.useMemo(
    () => [
      {
        id: "instrument",
        header: "Pair",
        accessor: (row) => (
          <div className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-full border bg-muted text-[0.625rem] font-bold">
              {row.instrument.slice(0, 2)}
            </span>
            <span className="font-semibold">{row.instrument}</span>
          </div>
        ),
        sortValue: (row) => row.instrument,
        filterValue: (row) => `${row.instrument} ${row.driver}`,
        hideable: false,
      },
      {
        id: "price",
        header: "Price",
        accessor: (row) => <span className="numeric">{row.price}</span>,
        sortValue: (row) => Number(row.price),
        align: "end",
      },
      {
        id: "change",
        header: "Change",
        accessor: (row) => {
          const value = Number(row.changePercent);
          return (
            <span
              className={cn(
                "numeric font-semibold",
                value >= 0 ? "text-positive-foreground" : "text-negative-foreground",
              )}
            >
              {value >= 0 ? "+" : ""}
              {row.changePercent}%
            </span>
          );
        },
        sortValue: (row) => Number(row.changePercent),
        align: "end",
      },
      {
        id: "range",
        header: "Range",
        accessor: (row) => (
          <div className="ml-auto flex w-24 items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-chart-1"
                style={{ width: `${row.rangePosition}%` }}
              />
            </div>
            <span className="numeric w-6 text-right text-muted-foreground">
              {row.rangePosition}
            </span>
          </div>
        ),
        sortValue: (row) => Number(row.rangePosition),
        align: "end",
      },
      {
        id: "volatility",
        header: "Volatility",
        accessor: (row) => <span className="numeric text-muted-foreground">{row.volatility}</span>,
        sortValue: (row) => Number(row.volatility),
        align: "end",
      },
      {
        id: "confidence",
        header: "Confidence",
        accessor: (row) => (
          <Badge
            variant={
              row.confidence === "high"
                ? "positive"
                : row.confidence === "medium"
                  ? "accent"
                  : "warning"
            }
          >
            {row.confidence}
          </Badge>
        ),
        sortValue: (row) => ({ low: 1, medium: 2, high: 3 })[row.confidence],
      },
      {
        id: "freshness",
        header: "Freshness",
        accessor: (row) => <StatusBadge status={row.freshness} />,
        sortValue: (row) => row.freshness,
        hideable: false,
      },
      {
        id: "actions",
        header: "Actions",
        accessor: (row) => <RowActions row={row} onOpen={onOpen} />,
        sortable: false,
        hideable: false,
        align: "end",
      },
    ],
    [onOpen],
  );
}

export { useFxMarketColumns };
