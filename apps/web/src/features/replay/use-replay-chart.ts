"use client";

import { type Candle, isReplayFrame, type ReplayFrame, type WalletId } from "@dexera/api-client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import type { TerminalInterval } from "@/lib/chart-interval";
import { leaveIfSignedOut } from "@/lib/login";
import { WEB_API } from "@/lib/web-api";
import { errorCode, failureMessage, webJson, withQuery } from "@/lib/web-client";
import { replayBars } from "./bars";

type Scale = { interval: TerminalInterval; context: readonly Candle[] };
const minute: Scale = { interval: "1m", context: [] };

export function useReplayChart(
  instrument: string,
  start: number,
  wallet: WalletId | undefined,
  number: number | undefined,
  frame: ReplayFrame | null,
  pause: () => void,
) {
  const [scale, setScale] = useState(minute);
  const [loading, setLoading] = useState<TerminalInterval | null>(null);
  const [failure, setFailure] = useState<{
    interval: TerminalInterval;
    message: string;
    changed?: boolean;
  } | null>(null);
  const cache = useRef(new Map<TerminalInterval, Scale>());
  const request = useRef<AbortController | null>(null);
  const limit = useCooldown();
  useEffect(() => () => request.current?.abort(), []);

  const bars = useMemo(
    () =>
      frame ? replayBars(frame.candles, start, frame.cursor_ms, scale.interval, scale.context) : [],
    [frame, start, scale],
  );

  // Context is anchored to the pinned opening, even if playback advances while fetching.
  // Never commit the returned step-zero clock, fills or position to the running replay.
  async function select(interval: TerminalInterval) {
    if (!frame?.version || interval === loading) return;
    request.current?.abort();
    setFailure(null);
    setLoading(null);
    const ready = interval === "1m" ? minute : cache.current.get(interval);
    if (ready) {
      setScale(ready);
      return;
    }
    if (limit.cooldown) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(interval);
    try {
      const { chart } = await webJson(
        withQuery(WEB_API.replay, {
          instrument,
          start_ms: start,
          wallet,
          number,
          end_ms: frame.end_ms,
          version: frame.version,
          chart_interval: interval,
        }),
        isReplayFrame,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (chart?.interval !== interval || !chart.candles.length) {
        pause();
        setFailure({
          interval,
          message: `No continuous ${interval} history at this start. Choose another interval.`,
        });
        return;
      }
      const next = { interval, context: chart.candles };
      cache.current.set(interval, next);
      setScale(next);
    } catch (error) {
      if (controller.signal.aborted || leaveIfSignedOut(error)) return;
      pause();
      limit.holdFor(error);
      setFailure({
        interval,
        message: failureMessage(error),
        changed: errorCode(error) === "replay_changed",
      });
    } finally {
      if (!controller.signal.aborted) setLoading(null);
    }
  }

  return { bars, interval: scale.interval, select, loading, failure, limit };
}
