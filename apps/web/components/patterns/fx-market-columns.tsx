"use client";

import * as React from "react";
import { MoreHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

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
import {
  compareDecimalStrings,
  formatDecimal,
  formatPercent,
  isNegativeDecimal,
} from "@/i18n/format";

function RowActions({ row, onOpen }: { row: FxRow; onOpen: (row: FxRow) => void }) {
  const { toast } = useToast();
  const t = useTranslations("ui.actions");

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("forPair", { instrument: row.instrument })}
          />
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
            {t("inspectEvidence")}
          </MenuItem>
          <MenuItem
            onClick={() =>
              toast({
                title: t("addedTitle", { instrument: row.instrument }),
                description: t("addedDescription"),
                tone: "success",
              })
            }
          >
            {t("addWatchlist")}
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

function useFxMarketColumns(onOpen: (row: FxRow) => void): DataGridColumn<FxRow>[] {
  const locale = useLocale();
  const t = useTranslations("ui.columns");
  const confidence = useTranslations("ui.confidence");
  const summaries = useTranslations("ui.fixtureSummaries");
  return React.useMemo(
    () => [
      {
        id: "rank",
        header: t("rank"),
        accessor: (row) => <span className="font-mono text-muted-foreground">{row.rank}</span>,
        sortValue: (row) => row.rank,
        hideable: false,
      },
      {
        id: "instrument",
        header: t("pair"),
        accessor: (row) => (
          <div className="flex items-center gap-2">
            <span className="grid size-6 place-items-center rounded-full border bg-muted text-[0.625rem] font-bold">
              {row.instrument.slice(0, 2)}
            </span>
            <span className="font-semibold">{row.instrument}</span>
          </div>
        ),
        sortValue: (row) => row.instrument,
        filterValue: (row) => `${row.instrument} ${summaries(`${row.messageKey}.driver`)}`,
        hideable: false,
      },
      {
        id: "price",
        header: t("price"),
        accessor: (row) => {
          if (
            row.freshness === "stale" ||
            row.freshness === "unavailable" ||
            row.freshness === "market_closed"
          ) {
            return (
              <span className="text-muted-foreground" aria-hidden="true">
                —
              </span>
            );
          }
          return <span className="numeric">{formatDecimal(locale, row.price)}</span>;
        },
        sortValue: (row) => row.price,
        compare: (left, right) => compareDecimalStrings(left.price, right.price),
        align: "end",
      },
      {
        id: "change",
        header: t("change"),
        accessor: (row) => {
          if (
            row.freshness === "stale" ||
            row.freshness === "unavailable" ||
            row.freshness === "market_closed"
          ) {
            return (
              <span className="text-muted-foreground" aria-hidden="true">
                —
              </span>
            );
          }
          const negative = isNegativeDecimal(row.changePercent);
          return (
            <span
              className={cn(
                "numeric font-semibold",
                negative ? "text-negative-foreground" : "text-positive-foreground",
              )}
            >
              {formatPercent(locale, row.changePercent)}
            </span>
          );
        },
        sortValue: (row) => row.changePercent,
        compare: (left, right) => compareDecimalStrings(left.changePercent, right.changePercent),
        align: "end",
      },
      {
        id: "range",
        header: t("range"),
        accessor: (row) => {
          if (
            row.freshness === "stale" ||
            row.freshness === "unavailable" ||
            row.freshness === "market_closed"
          ) {
            return (
              <div className="ml-auto flex w-24 items-center justify-end">
                <span className="text-muted-foreground" aria-hidden="true">
                  —
                </span>
              </div>
            );
          }
          return (
            <div className="ml-auto flex w-24 items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-chart-1"
                  style={{ width: `${row.rangePosition}%` }}
                />
              </div>
              <span className="numeric w-6 text-right text-muted-foreground">
                {formatDecimal(locale, row.rangePosition)}
              </span>
            </div>
          );
        },
        sortValue: (row) => row.rangePosition,
        compare: (left, right) => compareDecimalStrings(left.rangePosition, right.rangePosition),
        align: "end",
      },
      {
        id: "volatility",
        header: t("volatility"),
        accessor: (row) => {
          if (
            row.freshness === "stale" ||
            row.freshness === "unavailable" ||
            row.freshness === "market_closed"
          ) {
            return (
              <span className="text-muted-foreground" aria-hidden="true">
                —
              </span>
            );
          }
          return (
            <span className="numeric text-muted-foreground">
              {formatDecimal(locale, row.volatility)}
            </span>
          );
        },
        sortValue: (row) => row.volatility,
        compare: (left, right) => compareDecimalStrings(left.volatility, right.volatility),
        align: "end",
      },
      {
        id: "confidence",
        header: t("confidence"),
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
            {confidence(row.confidence)}
          </Badge>
        ),
        sortValue: (row) => ({ low: 1, medium: 2, high: 3 })[row.confidence],
      },
      {
        id: "freshness",
        header: t("freshness"),
        accessor: (row) => <StatusBadge status={row.freshness} />,
        sortValue: (row) => row.freshness,
        hideable: false,
      },
      {
        id: "actions",
        header: t("actions"),
        accessor: (row) => <RowActions row={row} onOpen={onOpen} />,
        sortable: false,
        hideable: false,
        align: "end",
      },
    ],
    [confidence, locale, onOpen, summaries, t],
  );
}

export { useFxMarketColumns };
