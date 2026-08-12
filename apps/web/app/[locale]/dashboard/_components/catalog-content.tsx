"use client";

import * as React from "react";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { BatchQualityPanel } from "./batch-quality-panel";
import { useCatalogColumns } from "./catalog-availability";
import { CatalogOverview } from "./catalog-overview";
import { DataGrid } from "@/components/patterns/data-grid";
import { Input } from "@/components/ui/input";
import type { InstrumentCatalog } from "../../../../../../contracts/generated/typescript/contracts";

export function CatalogContent({ catalog }: { catalog: InstrumentCatalog }) {
  const t = useTranslations("dashboard");
  const columns = useCatalogColumns();
  const [filterText, setFilterText] = React.useState("");

  return (
    <>
      <CatalogOverview catalog={catalog} />
      <BatchQualityPanel />
      <section className="mt-3 overflow-hidden rounded-xl border bg-card shadow-xs">
        <div className="flex flex-col gap-3 border-b p-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold">{t("table.title")}</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{t("table.description")}</p>
          </div>
          <label className="relative block w-full sm:w-72">
            <span className="sr-only">{t("search.label")}</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={filterText}
              onChange={(event) => {
                setFilterText(event.currentTarget.value);
              }}
              placeholder={t("search.placeholder")}
              aria-label={t("search.label")}
              className="pl-8"
            />
          </label>
        </div>
        <DataGrid
          ariaLabel={t("table.ariaLabel")}
          data={catalog.instruments}
          columns={columns}
          getRowId={(instrument) => instrument.id}
          filterText={filterText}
          initialSorting={[{ id: "symbol", desc: false }]}
          selectable={false}
        />
      </section>
    </>
  );
}
