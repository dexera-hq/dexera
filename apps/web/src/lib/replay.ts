import type { WalletId } from "@dexera/api-client";
import { ROUTES } from "./routes";
import { MINUTE_MS } from "./time";

export function replayHref(instrument: string, time: number, wallet?: WalletId, number?: number) {
  const query = new URLSearchParams({
    instrument,
    start_ms: String(Math.floor(time / MINUTE_MS) * MINUTE_MS),
  });
  if (wallet && number !== undefined) {
    query.set("wallet", wallet);
    query.set("number", String(number));
  }
  return `${ROUTES.replay}?${query}` as const;
}

export const isoMinute = (at: number) => new Date(at).toISOString().slice(0, 16);
