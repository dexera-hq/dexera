import { z } from "zod";

import type { SampleAsset } from "./crypto-sample-data";

export const CRYPTO_TABS = ["all", "watchlist", "gainers", "losers"] as const;
export type CryptoTab = (typeof CRYPTO_TABS)[number];

export function isCryptoTab(value: string): value is CryptoTab {
  return CRYPTO_TABS.some((tab) => tab === value);
}

export function filterAssets({
  assets,
  tab,
  search,
  watchlist,
}: {
  assets: SampleAsset[];
  tab: CryptoTab;
  search: string;
  watchlist: readonly string[];
}) {
  const needle = search.trim().toLowerCase();
  const matchesSearch = (asset: SampleAsset) =>
    needle === "" ||
    asset.name.toLowerCase().includes(needle) ||
    asset.symbol.toLowerCase().includes(needle);

  const matchesTab = (asset: SampleAsset) => {
    if (tab === "watchlist") return watchlist.includes(asset.id);
    if (tab === "gainers") return asset.change24hPercent > 0;
    if (tab === "losers") return asset.change24hPercent < 0;
    return true;
  };

  return assets.filter((asset) => matchesTab(asset) && matchesSearch(asset));
}

const WATCHLIST_STORAGE_KEY = "dexera.crypto.watchlist";

const watchlistSchema = z.array(z.string());

export function readWatchlist(): string[] {
  try {
    const raw = window.localStorage.getItem(WATCHLIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = watchlistSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function persistWatchlist(ids: readonly string[]) {
  try {
    window.localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // A watchlist that cannot be stored still works for this session.
  }
}

export function toggleWatchlist(ids: readonly string[], id: string) {
  return ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id];
}
