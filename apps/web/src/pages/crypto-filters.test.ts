import { beforeEach, describe, expect, it } from "vitest";

import {
  filterAssets,
  isCryptoTab,
  readWatchlist,
  persistWatchlist,
  toggleWatchlist,
} from "./crypto-filters";
import { SAMPLE_ASSETS, sampleMarketTotals } from "./crypto-sample-data";

describe("crypto filters", () => {
  it("keeps only gainers or only losers", () => {
    const gainers = filterAssets({
      assets: SAMPLE_ASSETS,
      tab: "gainers",
      search: "",
      watchlist: [],
    });
    const losers = filterAssets({
      assets: SAMPLE_ASSETS,
      tab: "losers",
      search: "",
      watchlist: [],
    });

    expect(gainers.length).toBeGreaterThan(0);
    expect(losers.length).toBeGreaterThan(0);
    expect(gainers.every((asset) => asset.change24hPercent > 0)).toBe(true);
    expect(losers.every((asset) => asset.change24hPercent < 0)).toBe(true);
    expect(gainers.some((asset) => losers.includes(asset))).toBe(false);
  });

  it("matches a search on either the name or the ticker", () => {
    const byName = filterAssets({
      assets: SAMPLE_ASSETS,
      tab: "all",
      search: "bitco",
      watchlist: [],
    });
    const bySymbol = filterAssets({
      assets: SAMPLE_ASSETS,
      tab: "all",
      search: "btc",
      watchlist: [],
    });

    expect(byName.map((asset) => asset.id)).toEqual(["bitcoin"]);
    expect(bySymbol.map((asset) => asset.id)).toEqual(["bitcoin"]);
  });

  it("shows only followed assets on the watchlist tab", () => {
    const rows = filterAssets({
      assets: SAMPLE_ASSETS,
      tab: "watchlist",
      search: "",
      watchlist: ["solana", "xrp"],
    });
    expect(rows.map((asset) => asset.id)).toEqual(["solana", "xrp"]);
  });

  it("combines the tab and the search rather than replacing one with the other", () => {
    const rows = filterAssets({
      assets: SAMPLE_ASSETS,
      tab: "losers",
      search: "e",
      watchlist: [],
    });
    expect(rows.every((asset) => asset.change24hPercent < 0)).toBe(true);
    expect(rows.every((asset) => /e/i.test(`${asset.name}${asset.symbol}`))).toBe(true);
  });

  it("toggles a watchlist entry both ways", () => {
    expect(toggleWatchlist([], "solana")).toEqual(["solana"]);
    expect(toggleWatchlist(["solana"], "solana")).toEqual([]);
    expect(toggleWatchlist(["solana"], "xrp")).toEqual(["solana", "xrp"]);
  });

  it("recognises only the declared tabs", () => {
    expect(isCryptoTab("gainers")).toBe(true);
    expect(isCryptoTab("everything")).toBe(false);
  });
});

describe("watchlist storage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("survives a round trip", () => {
    persistWatchlist(["bitcoin", "solana"]);
    expect(readWatchlist()).toEqual(["bitcoin", "solana"]);
  });

  it("discards a stored value that is not a list of ids rather than trusting part of it", () => {
    window.localStorage.setItem("dexera.crypto.watchlist", '{"not":"an array"}');
    expect(readWatchlist()).toEqual([]);

    window.localStorage.setItem("dexera.crypto.watchlist", '[1,2,"solana"]');
    expect(readWatchlist()).toEqual([]);

    window.localStorage.setItem("dexera.crypto.watchlist", "not json at all");
    expect(readWatchlist()).toEqual([]);
  });
});

describe("sample totals", () => {
  it("derives the header figures from the table rather than restating them", () => {
    const totals = sampleMarketTotals(SAMPLE_ASSETS);
    const summed = SAMPLE_ASSETS.reduce((total, asset) => total + asset.marketCapUsd, 0);

    expect(totals.marketCapUsd).toBe(summed);
    expect(totals.assetCount).toBe(SAMPLE_ASSETS.length);
    expect(totals.leaderSymbol).toBe("BTC");
    expect(totals.leaderDominancePercent).toBeCloseTo((1_279_400_000_000 / summed) * 100, 6);
  });

  it("keeps every rank unique so the default sort is stable", () => {
    const ranks = SAMPLE_ASSETS.map((asset) => asset.rank);
    expect(new Set(ranks).size).toBe(ranks.length);
  });
});
