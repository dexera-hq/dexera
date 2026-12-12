import type { WalletId } from "@dexera/api-client";
import { ROUTES } from "./routes";
import { MINUTE_MS } from "./time";

export const REPLAY_SPEEDS = [1, 2, 4] as const;
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

export function parseReplaySpeed(value: string | undefined): ReplaySpeed {
  return REPLAY_SPEEDS.find((speed) => String(speed) === value) ?? 1;
}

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
