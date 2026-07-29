"use client";

import { DialogContent, DialogRoot, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { MarketTable } from "@/components/patterns/market-table";
import { StatusBadge } from "@/components/patterns/status-badge";

export function AppShell() {
  return (
    <div className="shell">
      <header className="shell-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Dexera
        </div>
        <StatusBadge status="fixture" />
      </header>
      <main className="shell-main">
        <p className="eyebrow">Application foundation · fixture data</p>
        <h1 className="hero-title">Markets, made legible.</h1>
        <p className="hero-copy">
          A compact, provenance-first shell for deterministic market intelligence. Live market data
          and product workflows are deliberately outside this foundation.
        </p>
        <div className="toolbar">
          <DialogRoot>
            <DialogTrigger>Inspect foundation</DialogTrigger>
            <DialogContent
              title="Buildable, not connected"
              description="The shell uses licensed-safe fixtures and exposes no vendor, broker, or public market-data integration."
            />
          </DialogRoot>
          <Button onClick={() => document.getElementById("market-fixtures")?.focus()}>
            View fixture table
          </Button>
        </div>
        <section className="panel" aria-labelledby="market-fixtures">
          <div className="panel-header">
            <h2 className="panel-title" id="market-fixtures" tabIndex={-1}>
              Market fixture states
            </h2>
            <span className="numeric" aria-label="One instrument">
              01 instrument
            </span>
          </div>
          <MarketTable />
        </section>
      </main>
    </div>
  );
}
