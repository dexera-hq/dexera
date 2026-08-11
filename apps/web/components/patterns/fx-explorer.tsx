"use client";

import * as React from "react";
import { CalendarDays } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { DashboardToolbar } from "@/components/patterns/dashboard-toolbar";
import { DataGrid } from "@/components/patterns/data-grid";
import type { DataGridDensity, DataGridScenario } from "@/components/patterns/data-grid-types";
import type { FxRow } from "@/components/patterns/fx-explorer-data";
import { FxExplorerFilters } from "@/components/patterns/fx-explorer-filters";
import { FxExplorerSettings } from "@/components/patterns/fx-explorer-settings";
import { useFxMarketColumns } from "@/components/patterns/fx-market-columns";
import { EmptyState } from "@/components/patterns/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LocalizedDateTime } from "@/components/patterns/localized-date-time";

interface FxExplorerProps {
  scenario: DataGridScenario;
  onScenarioChange: (scenario: DataGridScenario) => void;
  onOpenDetails: (row: FxRow) => void;
}

function FxExplorer({ scenario, onScenarioChange, onOpenDetails }: FxExplorerProps) {
  const [filterText, setFilterText] = React.useState("");
  const [selectedPair, setSelectedPair] = React.useState<string | null>(null);
  const [density, setDensity] = React.useState<DataGridDensity>("compact");
  const [autoRefresh, setAutoRefresh] = React.useState(true);
  const [data, setData] = React.useState<{ snapshot: unknown; rows: FxRow[] } | null>(null);
  const [status, setStatus] = React.useState<"loading" | "error" | "success">("loading");

  const locale = useLocale();
  const t = useTranslations("ui.explorer");
  const tActions = useTranslations("ui.actions");
  const columns = useFxMarketColumns(onOpenDetails);

  const fetchMovers = React.useCallback(async () => {
    try {
      setStatus("loading");
      const response = await fetch("/api/v1/snapshot");
      if (!response.ok) {
        throw new Error("Failed to fetch snapshot");
      }

      const { parseMarketSnapshot } = await import("@/components/patterns/fx-explorer-data");
      const result = (await response.json()) as unknown;
      const parsed = parseMarketSnapshot(result);
      setData(parsed);
      setStatus("success");
    } catch {
      setStatus("error");
    }
  }, []);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchMovers();
  }, [fetchMovers]);

  return (
    <>
      <Tabs
        defaultValue="explorer"
        className="mt-3 gap-0 overflow-hidden rounded-xl border bg-card shadow-xs"
      >
        <div className="flex items-center justify-between border-b px-3 pt-2">
          <TabsList variant="line" aria-label={t("views")}>
            <TabsTrigger value="explorer">{t("explorer")}</TabsTrigger>
            <TabsTrigger value="movers">{t("movers")}</TabsTrigger>
            <TabsTrigger value="watchlist">{t("watchlist")}</TabsTrigger>
          </TabsList>
          {data !== null && (
            <Badge variant="outline" className="mb-2 hidden sm:inline-flex">
              <CalendarDays aria-hidden="true" />
              <LocalizedDateTime
                locale={locale}
                value={(data.snapshot as { observed_at: string }).observed_at}
              />
            </Badge>
          )}
        </div>
        <TabsContent value="explorer">
          <DashboardToolbar
            primary={
              <FxExplorerFilters
                filterText={filterText}
                selectedPair={selectedPair}
                onFilterTextChange={setFilterText}
                onSelectedPairChange={setSelectedPair}
              />
            }
            secondary={
              <FxExplorerSettings
                density={density}
                autoRefresh={autoRefresh}
                scenario={scenario}
                onDensityChange={setDensity}
                onAutoRefreshChange={setAutoRefresh}
                onScenarioChange={onScenarioChange}
              />
            }
          />
          {status === "loading" && <EmptyState kind="loading" />}
          {status === "error" && (
            <EmptyState
              kind="error"
              action={
                <Button variant="outline" onClick={() => void fetchMovers()}>
                  {tActions("retry")}
                </Button>
              }
            />
          )}
          {status === "success" && data && (
            <DataGrid
              ariaLabel={t("table")}
              data={data.rows}
              columns={columns}
              getRowId={(row) => row.instrument}
              filterText={selectedPair ?? filterText}
              initialSorting={[{ id: "rank", desc: false }]}
              density={density}
              scenario={scenario}
              onRowActivate={onOpenDetails}
            />
          )}
        </TabsContent>
        <TabsContent value="movers" className="p-8 text-center text-sm text-muted-foreground">
          {t("moversUnavailable")}
        </TabsContent>
        <TabsContent value="watchlist" className="p-8 text-center text-sm text-muted-foreground">
          {t("watchlistUnavailable")}
        </TabsContent>
      </Tabs>
    </>
  );
}

export { FxExplorer };
