import type { OutlookOverview } from "@dexera/api-client";

/** Each tracked market's outlook, by market. */
export const outlookByMarket = (overview: OutlookOverview | null) =>
  new Map(overview?.markets.map((outlook) => [outlook.instrument, outlook]) ?? []);
