"use client";

import * as React from "react";
import { CalendarDays } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { DashboardToolbar } from "@/components/patterns/dashboard-toolbar";
import { DataGrid } from "@/components/patterns/data-grid";
import type { DataGridDensity, DataGridScenario } from "@/components/patterns/data-grid-types";
import { fixture, fxRows, type FxRow } from "@/components/patterns/fx-explorer-data";
import { FxExplorerFilters } from "@/components/patterns/fx-explorer-filters";
import { FxExplorerSettings } from "@/components/patterns/fx-explorer-settings";
import { useFxMarketColumns } from "@/components/patterns/fx-market-columns";
import { Badge } from "@/components/ui/badge";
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
  const locale = useLocale();
  const t = useTranslations("ui.explorer");
  const columns = useFxMarketColumns(onOpenDetails);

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
          <Badge variant="outline" className="mb-2 hidden sm:inline-flex">
            <CalendarDays aria-hidden="true" />
            <LocalizedDateTime locale={locale} value={fixture.observed_at} />
          </Badge>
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
          <DataGrid
            ariaLabel={t("table")}
            data={fxRows}
            columns={columns}
            getRowId={(row) => row.instrument}
            filterText={selectedPair ?? filterText}
            density={density}
            scenario={scenario}
            onRowActivate={onOpenDetails}
          />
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
