"use client";

import {
  Add01Icon,
  ArrowRightDoubleIcon,
  Cancel01Icon,
  TimeQuarterPassIcon,
} from "@hugeicons/core-free-icons";
import { AnimatePresence, motion } from "motion/react";
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/arc/button/button";
import { Dialog, DialogTrigger } from "@/components/arc/dialog/dialog";
import {
  FloatingButtonGroup,
  type FloatingButtonGroupItem,
} from "@/components/arc/floating-button-group/floating-button-group";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import { ReplayStart } from "@/components/replay-start/replay-start";
import { isoMinute } from "@/lib/replay";
import { HOUR_MS } from "@/lib/time";
import { ValueStore } from "@/lib/value-store";
import styles from "./chart.module.css";
import { type ChartColors, ChartColorsProvider } from "./chart-colors";
import { DrawingBar } from "./drawing-bar";
import {
  ChartEngine,
  type ChartLayout,
  MIN_PRICE_AXIS,
  TIME_AXIS_HEIGHT,
  type ViewState,
} from "./engine";
import { IndicatorPickerContent } from "./indicator-picker";
import { type IndicatorActions, Legend, type LegendStore } from "./legend";
import type { ChartIcon } from "./plugin";
import { usePop } from "./pop";
import { type ChartRegistry, defaultRegistry } from "./registry";
import {
  changeItem,
  defaultSettings,
  drawingsFull,
  MAX_INDICATORS,
  newIndicator,
} from "./settings";
import { type ChartTheme, chartTheme } from "./theme";
import { Toolbox, type ToolboxActions } from "./toolbox";
import {
  type ChartBar,
  type ChartSettings,
  type ChartTool,
  CURSOR,
  type Drawing,
  type ExecutionMarker,
  PRICE_PANE,
} from "./types";

export type ChartHandle = {
  /**
   * Replaces the newest bar when `time` matches it, or appends a newer one; older bars are
   * ignored. On a chart without history, the first bar starts it.
   */
  update: (bar: ChartBar) => void;
  /**
   * Takes new history at once, as the `bars` prop would after the next render, so a live bar
   * that follows extends this history rather than the one before. Pass the same array as `bars`.
   */
  setBars: (bars: readonly ChartBar[]) => void;
  /** Gives the plot keyboard focus, for a control outside the chart that is about to leave. */
  focus: () => void;
};

export interface ChartProps {
  historical?: boolean;
  /** Explicit candle width for historical views, even with only one bar. */
  intervalSeconds?: number;
  executions?: readonly ExecutionMarker[];
  onReplayAt?: (time: number) => void;
  /**
   * Oldest first. A new array that still holds the old newest bar continues the series and keeps
   * the view (older history prepended, bars corrected, or bars appended, which a view showing the
   * newest follows); after an empty array (another market or interval) it shows the latest bars.
   */
  bars: readonly ChartBar[];
  /** Digits after the decimal point on the price scale. */
  precision: number;
  /** Accessible name, such as "BTC perpetual, 1h"; the chart adds its view, such as "candles". */
  label: string;
  /** Called when the view nears the oldest loaded bar, to load more history. */
  onReachStart?: () => void;
  /**
   * The views, indicators and drawing tools on offer; Dexera's own by default. Keep it stable
   * (made once, outside render): a new registry starts a new engine.
   */
  registry?: ChartRegistry;
  /**
   * The series view, indicators, magnet, each tool category's tool and the kept colors; kept
   * inside the chart when not given.
   */
  settings?: ChartSettings;
  onSettingsChange?: (settings: ChartSettings) => void;
  /** The drawings on this chart; kept inside the chart when not given. */
  drawings?: readonly Drawing[];
  onDrawingsChange?: (drawings: Drawing[]) => void;
  ref?: Ref<ChartHandle>;
}

const INITIAL_VIEW: ViewState = {
  following: true,
  autoScale: true,
  selected: null,
  canUndo: false,
};

/**
 * Dexera's price chart: candles or a line with live updates, indicators, and drawings made with
 * a toolbox. It draws on canvas through `ChartEngine`; React renders only the controls around it.
 * Every view, indicator and tool comes from the registry, so the controls list whatever it holds.
 */
export function Chart({
  bars,
  historical,
  intervalSeconds,
  executions,
  onReplayAt,
  precision,
  label,
  onReachStart,
  registry = defaultRegistry,
  settings: settingsProp,
  onSettingsChange,
  drawings: drawingsProp,
  onDrawingsChange,
  ref,
}: ChartProps) {
  const host = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const [replayPick, setReplayPick] = useState<{ chart: string; minute: string } | null>(null);
  const selecting = replayPick?.chart === label;
  const minute = selecting ? replayPick.minute : "";
  const selection = minute ? Date.parse(`${minute}:00Z`) : Number.NaN;
  const trigger = useRef<HTMLButtonElement>(null);
  const pickerTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (selecting) pickerTitle.current?.focus({ preventScroll: true });
  }, [selecting]);
  const closePicker = () => {
    setReplayPick(null);
    trigger.current?.focus();
  };
  const engine = useRef<ChartEngine | null>(null);
  const [legend] = useState<LegendStore>(() => new ValueStore());
  const [ownSettings, setOwnSettings] = useState(() => defaultSettings(registry));
  const [ownDrawings, setOwnDrawings] = useState<readonly Drawing[]>([]);
  const settings = settingsProp ?? ownSettings;
  const drawings = drawingsProp ?? ownDrawings;
  const [tool, setTool] = useState<ChartTool>(CURSOR);
  // A full chart puts its tool down, as the toolbox then offers none: after a sticky tool's last
  // drawing, or drawings from another tab.
  if (tool !== CURSOR && drawingsFull(drawings)) setTool(CURSOR);
  const [layout, setLayout] = useState<ChartLayout | null>(null);
  // The theme the engine paints with, for the color pickers; read once the chart is in the page.
  const [theme, setTheme] = useState<ChartTheme | null>(null);
  const [viewState, setViewState] = useState(INITIAL_VIEW);
  const [picking, setPicking] = useState(false);

  // What the engine's callbacks and the actions read at the time they run.
  const current = { label, onReplayAt, onReachStart, onSettingsChange, onDrawingsChange, settings };
  const latest = useRef(current);
  latest.current = current;

  const changeSettings = (next: Partial<ChartSettings>) => {
    const merged = { ...latest.current.settings, ...next };
    setOwnSettings(merged);
    latest.current.onSettingsChange?.(merged);
  };

  // The plot takes focus for a picked tool, and whenever the control holding it leaves: a
  // removed legend row, a corner button that no longer applies, the drawing toolbar after Hide or
  // Remove, or a control outside (through the handle).
  const focusPlot = useCallback(() => engine.current?.focus(), []);

  useImperativeHandle(
    ref,
    () => ({
      update: (bar) => engine.current?.update(bar),
      setBars: (bars) => engine.current?.setBars(bars),
      focus: focusPlot,
    }),
    [focusPlot],
  );

  const replayEnabled = !!onReplayAt;
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const resolved = chartTheme(element);
    setTheme(resolved);
    const instance = new ChartEngine(element, resolved, registry, {
      ...(historical ? { historical } : {}),
      ...(replayEnabled
        ? {
            onReplayAt: (time: number) =>
              setReplayPick({ chart: latest.current.label, minute: isoMinute(time * 1000) }),
          }
        : {}),
      onReachStart: () => latest.current.onReachStart?.(),
      onLegend: (value) => legend.set(value),
      onLayout: setLayout,
      onViewState: setViewState,
      onDrawingsChange: (next) => {
        setOwnDrawings(next);
        latest.current.onDrawingsChange?.(next);
      },
      onToolDone: () => setTool(CURSOR),
    });
    const observer = new MutationObserver(() => {
      const next = chartTheme(element);
      instance.setTheme(next);
      setTheme(next);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent"],
    });
    // Keep the historical wick clear of the controls and the wrapping OHLC legend.
    const header = historical ? top.current : null;
    const size =
      header &&
      new ResizeObserver(() => {
        instance.setLegendHeight(header.offsetTop + header.offsetHeight);
      });
    if (header && size) size.observe(header);
    engine.current = instance;
    return () => {
      size?.disconnect();
      observer.disconnect();
      instance.destroy();
      engine.current = null;
    };
  }, [legend, registry, historical, replayEnabled]);

  // Settings first, so the bars are measured against the right indicators. Every input is set
  // again when the engine is replaced (a new registry).
  useEffect(() => {
    const instance = engine.current;
    if (!instance) return;
    instance.setSeries(settings.series);
    instance.setIndicators(settings.indicators);
    instance.setMagnet(settings.magnet);
  }, [settings, registry]);

  useEffect(() => engine.current?.setPrecision(precision), [precision, registry]);
  useEffect(
    () => engine.current?.setBars(bars, intervalSeconds),
    [bars, registry, intervalSeconds],
  );
  useEffect(() => engine.current?.setDrawings(drawings), [drawings, registry]);
  useEffect(() => engine.current?.setExecutions(executions ?? []), [executions, registry]);
  useEffect(
    () =>
      engine.current?.selectReplayMinute(Number.isFinite(selection) ? selection / 1000 : undefined),
    [selection, registry],
  );
  useEffect(() => engine.current?.setTool(tool), [tool, registry]);

  const toolboxActions: ToolboxActions = {
    pick: (next) => {
      // Picking the current tool again puts it down.
      setTool((picked) => (picked === next ? CURSOR : next));
      focusPlot();
    },
    pickInCategory: (category, type) => {
      changeSettings({
        categoryTools: { ...latest.current.settings.categoryTools, [category]: type },
      });
      setTool(type);
    },
    setMagnet: (magnet) => changeSettings({ magnet }),
    setDrawingsHidden: (hidden) => engine.current?.setDrawingsHidden(hidden),
    undo: () => engine.current?.undo(),
    clearDrawings: () => engine.current?.clearDrawings(),
    focusPlot,
  };

  const viewName = (registry.series.get(settings.series)?.name ?? "").toLowerCase();
  const views: FloatingButtonGroupItem[] = [...registry.series.values()].map((series) => ({
    id: series.type,
    label: series.name,
    icon: <Icon icon={series.icon} />,
    pressed: settings.series === series.type,
    onSelect: () => changeSettings({ series: series.type }),
  }));

  const full = settings.indicators.length >= MAX_INDICATORS;
  const addIndicator = (type: string) => {
    const { indicators } = latest.current.settings;
    const config = indicators.length < MAX_INDICATORS && newIndicator(registry, type, indicators);
    if (config) changeSettings({ indicators: [...indicators, config] });
    setPicking(false);
  };
  const indicatorActions: IndicatorActions = {
    change: (id, change) =>
      changeSettings({
        indicators: latest.current.settings.indicators.map((config) => {
          const definition = registry.indicators.get(config.type);
          return config.id === id && definition
            ? changeItem(config, change, definition.options)
            : config;
        }),
      }),
    remove: (id) => {
      changeSettings({
        indicators: latest.current.settings.indicators.filter((config) => config.id !== id),
      });
      // Its legend row, and the control that had focus, go with it.
      focusPlot();
    },
  };
  const legendProps = {
    store: legend,
    precision,
    registry,
    configs: settings.indicators,
    actions: indicatorActions,
    onLeave: focusPlot,
  };

  const selected = drawings.find((item) => item.id === viewState.selected);
  const selectedTool = selected && registry.drawings.get(selected.type);

  // The axes' sizes, so the controls float over the plot and never over the axes.
  const stageStyle: CSSProperties = {
    "--chart-price-axis": `${layout?.priceAxisWidth ?? MIN_PRICE_AXIS}px`,
    "--chart-time-axis": `${TIME_AXIS_HEIGHT}px`,
  };
  const colors: ChartColors | null = theme && {
    theme,
    swatches: settings.swatches,
    onSwatchesChange: (swatches) => changeSettings({ swatches }),
  };

  return (
    <ChartColorsProvider value={colors}>
      <div className={styles.chart} role="figure" aria-label={`${label}, ${viewName}`}>
        <Toolbox
          registry={registry}
          settings={settings}
          tool={tool}
          drawings={drawings}
          canUndo={viewState.canUndo}
          actions={toolboxActions}
        />
        <div className={styles.stage} style={stageStyle}>
          <div
            ref={host}
            className={styles.canvas}
            onPointerDownCapture={(event) => {
              if (!selecting || event.button !== 0) return;
              const time = engine.current?.barAtClientX(event.clientX);
              if (time === undefined) return;
              event.stopPropagation();
              setReplayPick({ chart: label, minute: isoMinute(time * 1000) });
            }}
          />
          <div ref={top} className={styles.top}>
            <div className={styles.controls}>
              <FloatingButtonGroup
                label="Chart type"
                items={views}
                size="sm"
                iconOnly
                tooltipSide="bottom"
              />
              {onReplayAt && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!bars.length}
                  ref={trigger}
                  aria-expanded={selecting}
                  onClick={() =>
                    selecting
                      ? closePicker()
                      : setReplayPick({
                          chart: label,
                          minute: isoMinute(
                            Math.min(
                              Date.now() - HOUR_MS,
                              (bars.at(-1)?.time ?? Date.now() / 1000) * 1000,
                            ),
                          ),
                        })
                  }
                >
                  <Icon icon={TimeQuarterPassIcon} /> Replay
                </Button>
              )}
              <Dialog open={picking} onOpenChange={setPicking}>
                <Tooltip
                  content={full ? `Up to ${MAX_INDICATORS} indicators` : "Add an indicator"}
                  side="bottom"
                >
                  <DialogTrigger asChild>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className={historical ? styles.historyIndicators : undefined}
                      disabled={full}
                      // Focusable when full, so the tip saying why reaches the keyboard.
                      focusableWhenDisabled
                    >
                      <Icon icon={Add01Icon} />
                      Indicators
                    </Button>
                  </DialogTrigger>
                </Tooltip>
                {/* Arc's dialog shows it only while open, and plays its exit as it closes. */}
                <IndicatorPickerContent registry={registry} onSelect={addIndicator} />
              </Dialog>
            </div>
            <Legend {...legendProps} pane={PRICE_PANE} />
          </div>
          {layout?.panes.map((pane) => (
            <div
              key={pane.id}
              className={styles.paneLegend}
              style={{ "--pane-top": `${pane.top}px` }}
            >
              <Legend {...legendProps} pane={pane.id} />
            </div>
          ))}
          {onReplayAt && selecting && (
            <form
              className={styles.replayPicker}
              onKeyDown={(event) => {
                if (
                  event.key === "Escape" &&
                  event.currentTarget.contains(event.target as Node) &&
                  !event.defaultPrevented
                )
                  closePicker();
              }}
              onSubmit={(event) => {
                event.preventDefault();
                if (Number.isFinite(selection) && selection <= Date.now())
                  onReplayAt(selection / 1000);
              }}
            >
              <div className={styles.pickerTitle}>
                <h3 tabIndex={-1} ref={pickerTitle}>
                  Choose a starting candle
                </h3>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Cancel selection"
                  onClick={closePicker}
                >
                  <Icon icon={Cancel01Icon} />
                </Button>
              </div>
              <p>Tap a candle or choose a start time.</p>
              <ReplayStart
                minute={minute}
                onChange={(minute) => setReplayPick({ chart: label, minute })}
              />
              <div className={styles.pickerFields}>
                <Button
                  size="sm"
                  type="submit"
                  disabled={!Number.isFinite(selection) || selection > Date.now()}
                >
                  Start replay
                </Button>
              </div>
            </form>
          )}
          <DrawingBar
            selection={selected && selectedTool ? { drawing: selected, tool: selectedTool } : null}
            onChange={(id, change) => engine.current?.updateDrawing(id, change)}
            onRemove={(id) => engine.current?.removeDrawing(id)}
            onLeave={focusPlot}
          />
          <div className={styles.corner}>
            <AnimatePresence initial={false}>
              {!viewState.autoScale && (
                <CornerButton
                  key="auto"
                  tip="Fit prices to the view"
                  onClick={() => {
                    engine.current?.resetPriceScale();
                    focusPlot();
                  }}
                >
                  Auto
                </CornerButton>
              )}
              {!viewState.following && (
                <CornerButton
                  key="latest"
                  tip="Go to the latest price"
                  icon={ArrowRightDoubleIcon}
                  onClick={() => {
                    engine.current?.scrollToLatest();
                    focusPlot();
                  }}
                />
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </ChartColorsProvider>
  );
}

/**
 * A button in the plot's corner that pops in while it applies, such as Auto while the prices are
 * scaled by hand. An icon button takes its tip as its name.
 */
function CornerButton({
  tip,
  icon,
  onClick,
  children,
}: {
  tip: string;
  icon?: ChartIcon;
  onClick: () => void;
  children?: ReactNode;
}) {
  const pop = usePop();
  return (
    <motion.div {...pop}>
      <Tooltip content={tip}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-label={icon ? tip : undefined}
          onClick={onClick}
        >
          {icon ? <Icon icon={icon} /> : children}
        </Button>
      </Tooltip>
    </motion.div>
  );
}
