"use client";

import * as React from "react";
import { CalendarDays } from "lucide-react";

import { DashboardToolbar } from "@/components/patterns/dashboard-toolbar";
import { DataGrid } from "@/components/patterns/data-grid";
import type { DataGridDensity, DataGridScenario } from "@/components/patterns/data-grid-types";
import { fxRows, type FxRow } from "@/components/patterns/fx-explorer-data";
import { FxExplorerFilters } from "@/components/patterns/fx-explorer-filters";
import { FxExplorerSettings } from "@/components/patterns/fx-explorer-settings";
import { useFxMarketColumns } from "@/components/patterns/fx-market-columns";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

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
  const columns = useFxMarketColumns(onOpenDetails);

  return (
    <>
      <Tabs
        defaultValue="explorer"
        className="mt-3 gap-0 overflow-hidden rounded-xl border bg-card shadow-xs"
      >
        <div className="flex items-center justify-between border-b px-3 pt-2">
          <TabsList variant="line" aria-label="Research views">
            <TabsTrigger value="explorer">Explorer</TabsTrigger>
            <TabsTrigger value="movers">Movers</TabsTrigger>
            <TabsTrigger value="watchlist">Watchlist</TabsTrigger>
          </TabsList>
          <Badge variant="outline" className="mb-2 hidden sm:inline-flex">
            <CalendarDays aria-hidden="true" />
            10 Aug 2026 · 08:30 UTC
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
            ariaLabel="Deterministic FX market research fixtures"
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
          Movers are not available yet.
        </TabsContent>
        <TabsContent value="watchlist" className="p-8 text-center text-sm text-muted-foreground">
          Saved research is not available yet.
        </TabsContent>
      </Tabs>
    </>
  );
}

export { FxExplorer };
