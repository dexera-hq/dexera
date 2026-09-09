import StarIcon from "@hugeicons/core-free-icons/StarIcon";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMemo, useState } from "react";

import { Table, type TableColumn } from "@/components/beui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/beui/tabs";
import { MarketSparkline } from "@/components/market-sparkline";
import {
  type Direction,
  directionOf,
  formatCompactUsd,
  formatPercent,
  formatPrice,
  formatSignedPercent,
} from "@/lib/format-market";
import { m } from "@/lib/i18n";

import {
  CRYPTO_TABS,
  type CryptoTab,
  filterAssets,
  isCryptoTab,
  persistWatchlist,
  readWatchlist,
  toggleWatchlist,
} from "./crypto-filters";
import { SAMPLE_ASSETS, sampleMarketTotals, type SampleAsset } from "./crypto-sample-data";

const TAB_LABEL = {
  all: m.crypto_tab_all,
  watchlist: m.crypto_tab_watchlist,
  gainers: m.crypto_tab_gainers,
  losers: m.crypto_tab_losers,
} satisfies Record<CryptoTab, () => string>;

const CHANGE_TONE = {
  up: "text-[#087443]",
  down: "text-[var(--destructive)]",
  flat: "text-muted-foreground",
} satisfies Record<Direction, string>;

function Change({ value }: { value: number }) {
  return (
    <span className={`font-mono text-[13px] tabular-nums ${CHANGE_TONE[directionOf(value)]}`}>
      {formatSignedPercent(value)}
    </span>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground uppercase">
        {label}
      </p>
      <p className="mt-1.5 truncate font-display text-[22px] tracking-[-0.02em] tabular-nums">
        {value}
      </p>
    </div>
  );
}

export function CryptoPage() {
  const [tab, setTab] = useState<CryptoTab>("all");
  const [search, setSearch] = useState("");
  const [watchlist, setWatchlist] = useState<string[]>(readWatchlist);

  function toggle(id: string) {
    setWatchlist((current) => {
      const next = toggleWatchlist(current, id);
      persistWatchlist(next);
      return next;
    });
  }

  const totals = useMemo(() => sampleMarketTotals(SAMPLE_ASSETS), []);
  const rows = useMemo(
    () => filterAssets({ assets: SAMPLE_ASSETS, tab, search, watchlist }),
    [tab, search, watchlist],
  );

  const columns: TableColumn<SampleAsset>[] = [
    {
      key: "watch",
      header: "",
      width: "44px",
      cell: (asset) => {
        const following = watchlist.includes(asset.id);
        return (
          <button
            type="button"
            onClick={() => toggle(asset.id)}
            aria-pressed={following}
            aria-label={
              following
                ? m.crypto_watchlist_remove({ name: asset.name })
                : m.crypto_watchlist_add({ name: asset.name })
            }
            className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <HugeiconsIcon
              icon={StarIcon}
              className={`size-4 ${following ? "fill-current text-[#b8860b]" : ""}`}
            />
          </button>
        );
      },
    },
    {
      key: "rank",
      header: m.crypto_column_rank(),
      width: "52px",
      align: "right",
      sortable: true,
      cell: (asset) => (
        <span className="font-mono text-[12px] text-muted-foreground tabular-nums">
          {asset.rank}
        </span>
      ),
    },
    {
      key: "name",
      header: m.crypto_column_asset(),
      sortable: true,
      cell: (asset) => (
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate font-medium">{asset.name}</span>
          <span className="font-mono text-[11px] tracking-[0.08em] text-muted-foreground">
            {asset.symbol}
          </span>
        </span>
      ),
    },
    {
      key: "priceUsd",
      header: m.crypto_column_price(),
      align: "right",
      sortable: true,
      cell: (asset) => (
        <span className="font-mono text-[13px] tabular-nums">{formatPrice(asset.priceUsd)}</span>
      ),
    },
    {
      key: "change24hPercent",
      header: m.crypto_column_change_24h(),
      align: "right",
      sortable: true,
      cell: (asset) => <Change value={asset.change24hPercent} />,
    },
    {
      key: "change7dPercent",
      header: m.crypto_column_change_7d(),
      align: "right",
      sortable: true,
      cell: (asset) => <Change value={asset.change7dPercent} />,
    },
    {
      key: "weekTrend",
      header: m.crypto_column_trend(),
      width: "96px",
      sortValue: (asset) => asset.change7dPercent,
      cell: (asset) => (
        <MarketSparkline
          values={asset.weekTrend}
          className={CHANGE_TONE[directionOf(asset.change7dPercent)]}
        />
      ),
    },
    {
      key: "marketCapUsd",
      header: m.crypto_column_market_cap(),
      align: "right",
      sortable: true,
      cell: (asset) => (
        <span className="font-mono text-[13px] tabular-nums">
          {formatCompactUsd(asset.marketCapUsd)}
        </span>
      ),
    },
    {
      key: "volume24hUsd",
      header: m.crypto_column_volume(),
      align: "right",
      sortable: true,
      cell: (asset) => (
        <span className="font-mono text-[13px] text-muted-foreground tabular-nums">
          {formatCompactUsd(asset.volume24hUsd)}
        </span>
      ),
    },
  ];

  return (
    <div className="flex min-h-full flex-col overflow-visible bg-[#f7f8fa] px-4 py-5 text-foreground sm:px-6 lg:h-full lg:min-h-0 lg:overflow-hidden lg:px-8 lg:py-6">
      <section className="flex min-h-[640px] flex-1 flex-col overflow-hidden rounded-xl border border-[var(--waitlist-border)] bg-background shadow-[0_1px_2px_rgba(16,24,40,0.03)] lg:min-h-0">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--waitlist-border)] px-5 py-5 lg:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-[26px] tracking-[-0.03em]">{m.crypto_title()}</h1>
              <span className="rounded-full border border-[var(--waitlist-border)] bg-secondary px-2.5 py-1 font-mono text-[10px] tracking-[0.12em] text-muted-foreground">
                {m.crypto_sample_badge()}
              </span>
            </div>
            <p className="mt-1.5 text-[14px] text-muted-foreground">{m.crypto_subtitle()}</p>
          </div>
          <label className="w-full max-w-[280px] sm:w-auto">
            <span className="sr-only">{m.crypto_search_label()}</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={m.crypto_search_placeholder()}
              className="h-10 w-full rounded-lg border border-[var(--waitlist-border)] bg-background px-3 font-mono text-[13px] outline-none focus-visible:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/30"
            />
          </label>
        </header>

        <div className="grid grid-cols-2 gap-x-8 gap-y-5 border-b border-[var(--waitlist-border)] px-5 py-5 lg:grid-cols-4 lg:px-6">
          <StatTile
            label={m.crypto_stat_market_cap()}
            value={formatCompactUsd(totals.marketCapUsd)}
          />
          <StatTile label={m.crypto_stat_volume()} value={formatCompactUsd(totals.volume24hUsd)} />
          <StatTile
            label={m.crypto_stat_dominance({ symbol: totals.leaderSymbol })}
            value={formatPercent(totals.leaderDominancePercent)}
          />
          <StatTile label={m.crypto_stat_assets()} value={String(totals.assetCount)} />
        </div>

        <div className="border-b border-[var(--waitlist-border)] px-5 py-3 lg:px-6">
          <Tabs
            value={tab}
            onValueChange={(next) => {
              if (isCryptoTab(next)) setTab(next);
            }}
            variant="underline"
          >
            <TabsList>
              {CRYPTO_TABS.map((entry) => (
                <TabsTrigger key={entry} value={entry}>
                  {TAB_LABEL[entry]()}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          {rows.length === 0 ? (
            <p className="px-5 py-16 text-center text-[14px] text-muted-foreground lg:px-6">
              {tab === "watchlist" && search.trim() === ""
                ? m.crypto_empty_watchlist()
                : m.crypto_empty_search()}
            </p>
          ) : (
            <Table
              data={rows}
              columns={columns}
              getRowId={(asset) => asset.id}
              defaultSort={{ key: "rank", direction: "asc" }}
            />
          )}
        </div>

        <footer className="border-t border-[var(--waitlist-border)] px-5 py-3 lg:px-6">
          <p className="font-mono text-[11px] text-muted-foreground">{m.crypto_sample_note()}</p>
        </footer>
      </section>
    </div>
  );
}
