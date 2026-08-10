"use client";

import * as React from "react";

import {
  DashboardHeader,
  DesktopSidebar,
  MobileNavigation,
} from "@/components/patterns/app-navigation";
import { type DataGridScenario } from "@/components/patterns/data-grid";
import { FxDetailDrawer } from "@/components/patterns/fx-detail-drawer";
import { FxExplorer } from "@/components/patterns/fx-explorer";
import type { FxRow } from "@/components/patterns/fx-explorer-data";
import { MarketOverview } from "@/components/patterns/market-overview";

export function AppShell() {
  const [scenario, setScenario] = React.useState<DataGridScenario>("ready");
  const [selectedRow, setSelectedRow] = React.useState<FxRow | null>(null);
  const [detailOpen, setDetailOpen] = React.useState(false);
  const [mobileNavOpen, setMobileNavOpen] = React.useState(false);

  const openDetails = React.useCallback((row: FxRow) => {
    setSelectedRow(row);
    setDetailOpen(true);
  }, []);

  return (
    <div className="min-h-dvh bg-background lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)]">
      <DesktopSidebar />

      <div className="min-w-0">
        <DashboardHeader
          onOpenNavigation={() => {
            setMobileNavOpen(true);
          }}
        />
        <main className="mx-auto w-full max-w-[96rem] p-3 md:p-5">
          <MarketOverview
            onPreviewError={() => {
              setScenario("error");
            }}
          />
          <FxExplorer
            scenario={scenario}
            onScenarioChange={setScenario}
            onOpenDetails={openDetails}
          />
        </main>
      </div>

      <FxDetailDrawer row={selectedRow} open={detailOpen} onOpenChange={setDetailOpen} />
      <MobileNavigation open={mobileNavOpen} onOpenChange={setMobileNavOpen} />
    </div>
  );
}
