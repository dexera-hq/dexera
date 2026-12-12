"use client";
import {
  type Instrument,
  isInstrumentId,
  isReplayFrame,
  type PortfolioSide,
  type ReplayFrame,
  type WalletId,
} from "@dexera/api-client";
import {
  ArrowDown01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  Calendar03Icon,
  Clock01Icon,
  Invoice01Icon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  TradeUpIcon,
} from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatedCounter } from "@/components/arc/animated-counter/animated-counter";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogContent, DialogTrigger } from "@/components/arc/dialog/dialog";
import { DropdownMenu } from "@/components/arc/dropdown-menu/dropdown-menu";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { Chart } from "@/components/chart/chart";
import { IntervalControl } from "@/components/chart/interval-control";
import type { ExecutionMarker } from "@/components/chart/types";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { useCooldown } from "@/components/cooldown/use-cooldown";
import { Icon } from "@/components/icon/icon";
import { LoadingOverlay } from "@/components/loading/loading";
import { MarketLogo } from "@/components/market-logo/market-logo";
import { ReplayStart } from "@/components/replay-start/replay-start";
import { leaveIfSignedOut } from "@/lib/login";
import { formatPrice, marketName } from "@/lib/market-format";
import { writePreference } from "@/lib/preference-cookie";
import { isoMinute, REPLAY_SPEEDS, type ReplaySpeed, replayHref } from "@/lib/replay";
import { ROUTES } from "@/lib/routes";
import { MINUTE_MS } from "@/lib/time";
import { WEB_API } from "@/lib/web-api";
import { errorCode, failureMessage, webJson, withQuery } from "@/lib/web-client";
import { barOpen, intervalMs } from "./bars";
import styles from "./replay.module.css";
import { useReplayChart } from "./use-replay-chart";

type Orders = { step: number; entered?: number; side?: PortfolioSide; exit?: number };
type Props = {
  initialSpeed: ReplaySpeed;
  instrument: string;
  market: Instrument | undefined;
  start: number;
  trade: { walletId: WalletId; tradeNumber: number } | undefined;
};
const BASE_STEP_MS = 2000;
const initial: Orders = { step: 0 };

const clockFormat: Intl.DateTimeFormatOptions = {
  timeZone: "UTC",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};
const dayTime = new Intl.DateTimeFormat("en-GB", clockFormat);
const fillTime = new Intl.DateTimeFormat("en-GB", {
  ...clockFormat,
  second: "2-digit",
});
const amounts = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });
function money(value: number, signed = false) {
  const magnitude = Math.abs(value);
  const digits =
    magnitude > 0 && magnitude < 0.01 ? Math.min(8, 1 - Math.floor(Math.log10(magnitude))) : 2;
  return `${signed && value > 0 ? "+" : ""}${formatPrice(value, digits)}`;
}

export function Replay({ instrument, market, start, trade, initialSpeed }: Props) {
  const [frame, setFrame] = useState<ReplayFrame | null>(null);
  const [orders, setOrders] = useState(initial);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");

  const request = useRef<AbortController | null>(null);
  const autoRequest = useRef<AbortController | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(initialSpeed);
  const pause = useCallback(() => {
    setPlaying(false);
    if (autoRequest.current && request.current === autoRequest.current) {
      autoRequest.current.abort();
      request.current = null;
      autoRequest.current = null;
      setPending(false);
    }
  }, []);
  const pinned = useRef<{ version: string; end_ms: number } | undefined>(undefined);
  const [changed, setChanged] = useState(false);
  const limit = useCooldown();
  const { holdFor } = limit;
  const retry = useRef(initial);
  const label = market ? marketName(market) : instrument;
  const precision = market?.price_decimals ?? 4;
  const back = trade ? ROUTES.portfolio : withQuery(ROUTES.terminal, { instrument });
  const wallet = trade?.walletId,
    number = trade?.tradeNumber;
  const load = useCallback(
    async (next: Orders, automatic = false) => {
      if (request.current) return;
      const controller = new AbortController();
      request.current = controller;
      if (automatic) autoRequest.current = controller;
      retry.current = next;
      setPending(true);
      setError("");
      try {
        const data = await webJson(
          withQuery(WEB_API.replay, {
            instrument,
            start_ms: start,
            wallet,
            number,
            ...next,
            ...pinned.current,
          }),
          isReplayFrame,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (next.step && !data.candles.length) {
          setError("The next candle or funding settlement is unavailable. Your replay is paused.");
          return;
        }
        if (!data.missing_basis) pinned.current = { version: data.version, end_ms: data.end_ms };
        setOrders(next);
        setFrame(data);
      } catch (failure) {
        if (!controller.signal.aborted && errorCode(failure) === "replay_changed") setChanged(true);
        if (!controller.signal.aborted && !leaveIfSignedOut(failure)) {
          holdFor(failure);
          setError(failureMessage(failure));
        }
      } finally {
        if (!controller.signal.aborted) {
          request.current = null;
          autoRequest.current = null;
          setPending(false);
        }
      }
    },
    [instrument, start, wallet, number, holdFor],
  );
  useEffect(() => {
    if (!isInstrumentId(instrument)) {
      setPending(false);
      return;
    }
    void load(initial);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [instrument, load]);
  const chart = useReplayChart(instrument, start, wallet, number, frame, pause);
  const { bars, interval } = chart;
  const elapsed = frame && Math.floor((frame.cursor_ms % intervalMs[interval]) / MINUTE_MS);
  const minutesLeft = elapsed ? intervalMs[interval] / MINUTE_MS - elapsed : 0;
  const timeLeft = [
    minutesLeft >= 60 && `${Math.floor(minutesLeft / 60)}h`,
    minutesLeft % 60 !== 0 && `${minutesLeft % 60}m`,
  ]
    .filter(Boolean)
    .join(" ");
  const position = frame?.position;
  const executions = useMemo(() => {
    const marks: ExecutionMarker[] = [];
    if (position)
      marks.push({
        time: barOpen(
          trade ? position.opening_at_ms : position.opening_at_ms - MINUTE_MS,
          interval,
        ),
        price: position.opening_price,
        label: "Entry",
      });
    if (position?.exit_price != null)
      marks.push({
        time: barOpen(start + (orders.step - 1) * MINUTE_MS, interval),
        price: position.exit_price,
        label: "Exit",
      });
    return marks;
  }, [position, orders.step, start, trade, interval]);
  const done = position?.exit_price != null;
  const ticket = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!done) return;
    ticket.current?.querySelector("h2")?.focus({ preventScroll: true });
    ticket.current?.scrollIntoView({ block: "nearest" });
  }, [done]);
  const span = frame?.ranges.find((r) => r.from_ms <= start && start <= r.to_ms);
  const nextAt = start + (orders.step + 1) * MINUTE_MS;
  const canAdvance = !!(
    span &&
    frame &&
    !frame.missing_basis &&
    nextAt <= span.to_ms &&
    orders.step < frame.max_step &&
    !limit.cooldown &&
    !done &&
    !changed
  );
  const finalCandle = !!span && nextAt + MINUTE_MS > span.to_ms;
  const next = (extra: Partial<Orders> = {}) => {
    if (!canAdvance || (pending && !autoRequest.current)) return;
    pause();
    void load({ ...orders, step: orders.step + 1, ...extra });
  };
  const enter = (side: PortfolioSide) => next({ side, entered: orders.step + 1 });
  const perp = instrument.endsWith("-PERP");
  const quote = market?.quote ?? (perp ? "USD" : (instrument.split("-")[1] ?? "USD"));
  const empty =
    !pending && (!isInstrumentId(instrument) || frame?.missing_basis || (frame && !bars.length));
  const title = frame?.missing_basis ? "Position history unavailable" : "No playable history here";
  const base = market?.base ?? instrument.split("-")[0];
  const available = span && frame ? Math.min(frame.end_ms, span.to_ms) : start;
  const steps = Math.max(0, (available - start) / MINUTE_MS);
  const canStep = canAdvance && !(position && finalCandle);
  const showNext = trade && frame && (done || (!orders.step && (empty || steps === 0) && !error));
  const busy = pending && !playing;
  const canPlay = canStep && !error && !busy;
  useEffect(() => {
    if (!playing) return;
    if (!canStep || error || document.hidden) {
      pause();
      return;
    }
    const stopIfHidden = () => {
      if (document.hidden) pause();
    };
    document.addEventListener("visibilitychange", stopIfHidden);
    window.addEventListener("pagehide", pause);
    const timer = pending
      ? undefined
      : window.setTimeout(() => {
          if (document.hidden) pause();
          else void load({ ...orders, step: orders.step + 1 }, true);
        }, BASE_STEP_MS / speed);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", stopIfHidden);
      window.removeEventListener("pagehide", pause);
    };
  }, [playing, speed, canStep, error, pending, load, orders, pause]);
  const advance = useRef<() => void>(() => {});
  advance.current = () => {
    if (canStep) next();
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "n" ||
        event.repeat ||
        event.isComposing ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey
      )
        return;
      if (
        document.querySelector('[role="dialog"], [role="menu"]') ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      event.preventDefault();
      advance.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const figures = position && (
    <dl className={styles.figures}>
      {!done && (
        <Metric name="Opening fill" value={formatPrice(position.opening_price, precision)} />
      )}
      {trade && (
        <>
          <Metric name="Average entry" value={formatPrice(position.basis, precision)} />
          <Metric name="Cost basis" value={money(position.cost_basis)} />
        </>
      )}
      <Metric name="Fees paid" value={money(position.fees)} />
      {perp && <Metric name="Funding" value={money(position.funding, true)} />}
    </dl>
  );
  return (
    <main className={styles.page}>
      <nav className={styles.nav} aria-label="Replay navigation">
        <a href={back}>
          <Icon icon={ArrowLeft01Icon} />
          {trade ? "Portfolio" : "Terminal"}
        </a>
        <span aria-hidden="true">/</span>
        <h1>Market replay</h1>
      </nav>
      <header className={styles.heading}>
        <div className={styles.market}>
          {isInstrumentId(instrument) && <MarketLogo market={instrument} size={28} />}
          <div>
            <h2>{label}</h2>
            <span>
              {[!perp && "Spot", frame?.source === "simulated" && "Demo market"]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        </div>
        {!!bars.length && (
          <IntervalControl
            interval={chart.loading ?? interval}
            className={styles.intervals}
            onChange={chart.select}
          />
        )}
        <div className={styles.utilities}>
          {!trade && (
            <StartDialog instrument={instrument} start={start} frame={frame} onOpen={pause} />
          )}
          <Dialog
            onOpenChange={(open) => {
              if (open) pause();
            }}
          >
            <DialogTrigger asChild>
              <Button variant="ghost" size="sm" aria-label="Costs & fills" title="Costs & fills">
                <Icon icon={Invoice01Icon} />
                <span className={trade ? undefined : styles.costLabel}>Costs &amp; fills</span>
              </Button>
            </DialogTrigger>
            <DialogContent
              title="Costs & fills"
              description="These assumptions apply to simulated orders."
            >
              <dl className={styles.costs}>
                <Metric name="Fill price" value="Next minute’s close" />
                <Metric name="Adverse slippage" value="0.02%" />
                <Metric name="Fee per fill" value="0.05%" />
                {perp && <Metric name="Funding" value="Hourly settlement" />}
              </dl>
              {perp && (
                <p className={styles.help}>
                  Funding uses the historical rate and the last closed candle as the reference
                  price.
                </p>
              )}
              {trade && (
                <p className={styles.help}>
                  Your opening fill and subsequent size changes use the recorded prices and fees
                  until you exit.
                </p>
              )}
            </DialogContent>
          </Dialog>
        </div>
      </header>
      <div className={styles.workspace}>
        <section className={styles.deck} aria-label="Historical price chart">
          <CooldownNotice cooldown={chart.limit.cooldown} ended={chart.limit.ended} />
          {chart.failure && !chart.limit.cooldown && (
            <div className={styles.chartNotice} role="alert">
              <span>{chart.failure.message}</span>
              {chart.failure.changed ? (
                <a href={window.location.href}>Restart replay</a>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => chart.failure && chart.select(chart.failure.interval)}
                >
                  Retry {chart.failure.interval}
                </Button>
              )}
            </div>
          )}
          <div className={styles.plot}>
            {chart.loading && (
              <span className={styles.intervalLoading} role="status">
                Loading {chart.loading}…
              </span>
            )}
            {!!bars.length && !frame?.missing_basis && (
              <Chart
                historical
                intervalSeconds={intervalMs[interval] / 1000}
                executions={executions}
                bars={bars}
                precision={precision}
                label={`${label}, replay, ${interval}`}
              />
            )}
            {empty && (
              <div className={styles.empty}>
                <EmptyState
                  title={title}
                  description={
                    frame?.missing_basis
                      ? "The opening execution or subsequent position history could not be verified."
                      : trade
                        ? "One-minute history is unavailable at this trade’s opening."
                        : "Choose another starting minute for this market."
                  }
                />
                {!trade && !frame?.ranges.length && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      window.location.assign(replayHref(instrument, Date.now() - 60 * MINUTE_MS))
                    }
                  >
                    Check recent history
                  </Button>
                )}
              </div>
            )}
            {!frame && error && (
              <EmptyState
                title="Replay paused"
                description="Historical data could not be loaded."
              />
            )}
            <LoadingOverlay
              loading={pending && !frame}
              label="Loading replay"
              sample={<div className={styles.sample}>Historical candles</div>}
            />
          </div>
          {frame && position?.exit_price != null ? (
            <ExecutionPath
              opening={position.opening_at_ms}
              exit={frame.cursor_ms}
              openingPrice={formatPrice(position.opening_price, precision)}
              exitPrice={formatPrice(position.exit_price, precision)}
            />
          ) : showNext ? null : (
            <div className={styles.transport}>
              <div className={styles.transportRow}>
                <div className={styles.clock}>
                  <Icon icon={Clock01Icon} />
                  <div>
                    <span className={styles.caption}>
                      {trade && !orders.step ? "Trade opened" : "Replay time"}
                      {minutesLeft > 0 && ` · ${timeLeft} left in candle`}
                    </span>
                    <time
                      key={frame?.cursor_ms}
                      dateTime={frame ? new Date(frame.cursor_ms).toISOString() : undefined}
                    >
                      {frame
                        ? (trade && orders.step === 0 ? fillTime : dayTime).format(
                            frame.cursor_ms,
                          ) + " UTC"
                        : "—"}
                    </time>
                  </div>
                </div>
                <div className={styles.playback}>
                  <Button
                    disabled={!playing && !canPlay}
                    onClick={() => (playing ? pause() : setPlaying(true))}
                    aria-label={playing ? "Pause playback" : "Play replay"}
                  >
                    <Icon icon={playing ? PauseIcon : PlayIcon} />
                    {playing ? "Pause" : "Play"}
                  </Button>
                  <DropdownMenu
                    label="Playback speed"
                    side="top"
                    disabled={!canStep}
                    value={String(speed)}
                    trigger={
                      <Button
                        variant="ghost"
                        aria-label={`Playback speed, ${speed}×`}
                        title="Playback speed"
                      >
                        {speed}×
                        <Icon icon={ArrowDown01Icon} />
                      </Button>
                    }
                    items={REPLAY_SPEEDS.map((rate) => ({
                      label: `${rate}× · ${BASE_STEP_MS / rate / 1000} s per ${interval === "1m" ? "candle" : "minute"}`,
                      value: String(rate),
                      onSelect: () => {
                        setSpeed(rate);
                        writePreference("replaySpeed", String(rate));
                      },
                    }))}
                  />
                  <Button
                    variant="secondary"
                    disabled={!canStep || busy}
                    onClick={() => next()}
                    aria-keyshortcuts="N"
                  >
                    <Icon icon={NextIcon} />
                    {interval === "1m" ? "Next candle" : "Next minute"}
                  </Button>
                </div>
              </div>
              {steps > 0 && (
                <div className={styles.timeline}>
                  <div
                    className={styles.track}
                    role="progressbar"
                    aria-label="Minutes replayed"
                    aria-valuemin={0}
                    aria-valuemax={steps}
                    aria-valuenow={orders.step}
                  >
                    <div
                      className={styles.played}
                      style={{ width: `${(100 * orders.step) / steps}%` }}
                    />
                  </div>
                  <div className={styles.scale}>
                    <span>{clockTime(start)}</span>
                    <span>
                      {orders.step} / {steps} min
                    </span>
                    <span>{clockTime(available)} UTC</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
        <aside
          ref={ticket}
          className={styles.ticket}
          aria-label="Replay controls"
          aria-busy={pending}
        >
          <div className={styles.ticketTitle}>
            <Icon icon={TradeUpIcon} />
            <h2 tabIndex={done ? -1 : undefined}>
              {done ? "Replay result" : "Simulated position"}
            </h2>
            {done && position && (
              <span className={styles.closedSide}>
                {position.short ? "Short" : "Long"} · {amounts.format(position.quantity)} {base}
              </span>
            )}
          </div>
          {position?.actual_net != null ? (
            <Outcome net={position.net} actual={position.actual_net} quote={quote} />
          ) : (
            <div className={styles.position} data-state={position ? "held" : "flat"}>
              <span className={styles.caption}>
                {done ? "Simulated net P&L" : "Net P&L"} · {quote}
              </span>
              <strong data-tone={position ? Math.sign(position.net) : 0}>
                {position ? (
                  <AnimatedCounter
                    value={position.net}
                    prefix={position.net > 0 ? "+" : ""}
                    decimals={money(position.net).split(".")[1]?.length ?? 2}
                  />
                ) : (
                  "—"
                )}
              </strong>
              {!done && (
                <span className={styles.side} key={position ? "open" : "flat"}>
                  {position
                    ? `${position.short ? "Short" : "Long"} · ${amounts.format(position.quantity)} ${base}`
                    : pending && !frame
                      ? "Loading position"
                      : empty || (error && !frame)
                        ? "Unavailable"
                        : "No open position"}
                </span>
              )}
            </div>
          )}
          {done && trade ? (
            <details className={styles.breakdown}>
              <summary>
                Execution details <Icon icon={ArrowDown01Icon} size={16} />
              </summary>
              {figures}
            </details>
          ) : (
            figures
          )}
          {!trade && !position && !!bars.length && (
            <dl className={styles.figures}>
              <Metric name="Order size" value={`1 ${base}`} />
            </dl>
          )}
          {!done && !showNext && (
            <div className={styles.actions}>
              {position ? (
                <Button
                  variant="secondary"
                  disabled={!canAdvance || busy}
                  onClick={() => next({ exit: 1 })}
                >
                  Exit position
                </Button>
              ) : (
                !trade && (
                  <>
                    <Button
                      variant="secondary"
                      disabled={!canAdvance || busy || finalCandle}
                      onClick={() => enter("long")}
                    >
                      {perp ? "Enter long" : "Buy spot"}
                    </Button>
                    {perp && (
                      <Button
                        variant="secondary"
                        disabled={!canAdvance || busy || finalCandle}
                        onClick={() => enter("short")}
                      >
                        Enter short
                      </Button>
                    )}
                  </>
                )
              )}
            </div>
          )}
          <CooldownNotice cooldown={limit.cooldown} ended={limit.ended} />
          {error && !limit.cooldown && (
            <div role="alert" className={styles.notice}>
              {error}
              {changed ? (
                <a href={window.location.href}>Restart replay</a>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending}
                  onClick={() => void load(retry.current)}
                >
                  Try again
                </Button>
              )}
            </div>
          )}
          {position && !done && canAdvance && finalCandle && (
            <p className={styles.notice}>
              {interval === "1m" ? "One candle" : "One minute"} remains for your exit.
            </p>
          )}
          {!done && !changed && !limit.cooldown && span && !canAdvance && !frame?.missing_basis && (
            <p role="status" className={styles.notice}>
              End of the playable period.
            </p>
          )}
          {showNext && <NextTrade wallet={trade.walletId} next={frame.next_trade} />}
          {done && trade && (
            <a
              className={styles.returnTrade}
              href={withQuery(ROUTES.portfolio, {
                wallet: trade.walletId,
                trade: trade.tradeNumber,
              })}
            >
              View original trade
              <Icon icon={ArrowRight01Icon} />
            </a>
          )}
        </aside>
      </div>
    </main>
  );
}

const clockTime = (ms: number) => new Date(ms).toISOString().slice(11, 16);

function ExecutionPath({
  opening,
  exit,
  openingPrice,
  exitPrice,
}: {
  opening: number;
  exit: number;
  openingPrice: string;
  exitPrice: string;
}) {
  const seconds = Math.floor((exit - opening) / 1000);
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return (
    <div className={styles.execution}>
      <div>
        <span>Opening fill</span>
        <strong>{openingPrice}</strong>
        <time dateTime={new Date(opening).toISOString()}>{fillTime.format(opening)} UTC</time>
      </div>
      <div className={styles.elapsed}>
        <span>
          {minutes > 0 && `${minutes}m`}
          {remainder > 0 && ` ${remainder}s`}
          {seconds === 0 && "<1s"}
        </span>
      </div>
      <div>
        <span>Exit price</span>
        <strong>{exitPrice}</strong>
        <time dateTime={new Date(exit).toISOString()}>{fillTime.format(exit)} UTC</time>
      </div>
    </div>
  );
}

function Outcome({ net, actual, quote }: { net: number; actual: number; quote: string }) {
  const extent = Math.max(Math.abs(net), Math.abs(actual)) || 1;
  const difference = net - actual;
  return (
    <div className={styles.comparison} role="status">
      {[
        { label: "Simulated net P&L", value: net },
        { label: "Actual net P&L", value: actual },
      ].map(({ label, value }) => (
        <div key={label} className={styles.resultRow} data-tone={Math.sign(value)}>
          <div>
            <span>{label}</span>
            <strong>{money(value, true)}</strong>
          </div>
          <div className={styles.meter} aria-hidden="true">
            <span style={{ width: `${(50 * Math.abs(value)) / extent}%` }} />
          </div>
        </div>
      ))}
      <div className={styles.delta} data-tone={Math.sign(difference)}>
        <span>Difference</span>
        <strong>
          <AnimatedCounter
            value={difference}
            prefix={difference > 0 ? "+" : ""}
            decimals={money(difference).split(".")[1]?.length ?? 2}
          />
          <span>{quote}</span>
        </strong>
      </div>
    </div>
  );
}

function NextTrade({ wallet, next }: { wallet: WalletId; next: ReplayFrame["next_trade"] }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const restored = () => setLeaving(false);
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);
  if (!next)
    return (
      <p className={styles.end} role="status">
        End of this wallet’s trade history
      </p>
    );
  const href = replayHref(next.instrument, next.opened_at_ms, wallet, next.number);
  return (
    <div className={styles.nextTrade}>
      <div className={styles.preview} id="next-trade-preview">
        <MarketLogo market={next.instrument} size={28} />
        <div>
          <strong>{next.instrument.split("-")[0]} perpetual</strong>
          <span>{next.short ? "Short" : "Long"}</span>
          <div>{dayTime.format(next.opened_at_ms)} UTC</div>
        </div>
      </div>
      <Button
        loading={leaving}
        aria-describedby="next-trade-preview"
        onClick={() => {
          setLeaving(true);
          window.location.assign(href);
        }}
      >
        Next trade
        <Icon icon={ArrowRight02Icon} />
      </Button>
    </div>
  );
}

function StartDialog({
  instrument,
  start,
  frame,
  onOpen,
}: {
  onOpen: () => void;
  instrument: string;
  start: number;
  frame: ReplayFrame | null;
}) {
  const [date, setDate] = useState(isoMinute(start));
  const ranges = frame?.ranges.filter((r) => r.to_ms - r.from_ms >= 2 * MINUTE_MS) ?? [];
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) onOpen();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm" aria-label="Change start" title="Change start">
          <Icon icon={Calendar03Icon} />
          <span className={styles.changeLabel}>Change start</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Choose a start time"
        description="Select a minute to start a new replay."
      >
        <form
          className={styles.dateForm}
          onSubmit={(e) => {
            e.preventDefault();
            const at = Date.parse(`${date}:00Z`);
            if (date && Number.isFinite(at) && at <= Date.now())
              window.location.assign(replayHref(instrument, at));
          }}
        >
          <ReplayStart minute={date} onChange={setDate} />
          <div className={styles.history}>
            <h3>Available in this window</h3>
            {ranges.length ? (
              ranges.map((range) => (
                <button
                  type="button"
                  key={range.from_ms}
                  onClick={() => setDate(isoMinute(range.from_ms))}
                >
                  <span>
                    {dayTime.format(range.from_ms)} –{" "}
                    {new Date(range.to_ms).getUTCDate() === new Date(range.from_ms).getUTCDate()
                      ? clockTime(range.to_ms)
                      : dayTime.format(range.to_ms)}{" "}
                    UTC
                  </span>
                  <Icon icon={ArrowRight01Icon} />
                </button>
              ))
            ) : (
              <p>No continuous history found.</p>
            )}
          </div>
          <Button type="submit" disabled={!date}>
            Start replay
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function Metric({ name, value }: { name: string; value: string }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{value}</dd>
    </div>
  );
}
