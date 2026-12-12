// The chart engine: owns two canvases, the scales, the render loop and every pointer and key
// interaction. It is plain TypeScript; the React component in `chart.tsx` drives it.

import { formatPrice } from "@/lib/market-format";
import { clamp } from "@/lib/scale";
import { isShortcut, UNDO_KEY } from "@/lib/shortcut";
import { matchesMedia, REDUCED_MOTION, watchMedia } from "@/lib/use-media";
import type { DrawingTool, Shape } from "./drawings/drawing-tool";
import { type Frame, hairline, LINE_WIDTH, labelBox, rule } from "./frame";
import { formatValue, STUDY_PRECISION } from "./indicators/format";
import type { IndicatorDefinition, Placement, Study } from "./indicators/indicator";
import {
  approach,
  barInterval,
  closedUp,
  DEFAULT_INTERVAL,
  distance,
  easeOut,
  FRAME_MS,
  indexOfTime,
  indexOfX,
  priceStep,
  priceTicks,
  type Range,
  rightFor,
  simplify,
  timeOfIndex,
  union,
  upsertBar,
  widen,
  xOfIndex,
} from "./math";
import { parseOptions, sameOptions } from "./options";
import { chartColor } from "./palette";
import { drawPlots, type LegendValue, type Paint, paintOf, plotsLegend, plotsRange } from "./plots";
import { type ChartRegistry, defaultSeries } from "./registry";
import { changeItem, drawingsFull, MAX_PATH_POINTS, newDrawing, withHidden } from "./settings";
import type { ChartTheme } from "./theme";
import { countdown, formatCrosshairTime, TickCache, timeTicks } from "./time-axis";
import {
  type Anchor,
  type ChartBar,
  type ChartItemChange,
  type ChartTool,
  CURSOR,
  type Drawing,
  type ExecutionMarker,
  type IndicatorConfig,
  type Point,
  PRICE_PANE,
} from "./types";

/** Bars of empty space kept right of the newest bar when following live prices. */
const RIGHT_OFFSET = 6;
const MIN_SPACING = 0.5;
const MAX_SPACING = 80;
const DEFAULT_SPACING = 8;
/** Bars from the oldest loaded one that ask for more history. */
const REACH_START_BARS = 20;
/** The time axis' height, and the price axis' least width; the controls lay out around them. */
export const TIME_AXIS_HEIGHT = 28;
export const MIN_PRICE_AXIS = 56;
/** An indicator's own pane takes this share of the plot's height, within the bounds after it. */
const PANE_SHARE = 0.2;
const MIN_PANE = 72;
const MAX_PANE = 160;
/** The price pane keeps this much height while there is room; past it, the indicator panes shrink. */
const ROOMY_PRICE = 120;
/** The least height any pane gets, however many there are. */
const MIN_SQUEEZED = 40;
/** The strips along the price pane's bottom take this share of its height. */
const STRIP_SHARE = 0.2;
/** Space kept above the prices, as a share of their range, and below them. */
const PRICE_HEADROOM = 0.1;
const PRICE_FOOTROOM = 0.08;
/** Between the lowest price and the top of the strips along the price pane's bottom. */
const STRIP_GAP = 0.02;
/** A strip grows up from its base with this headroom; an indicator pane keeps this margin. */
const STRIP_HEADROOM = 0.05;
const PANE_MARGIN = 0.12;
/** Space left and right of the price axis labels, and how far too wide the axis gets before it narrows. */
const PRICE_AXIS_PADDING = 20;
const PRICE_AXIS_SLACK = 16;
/** From the plot's right edge to the price axis labels, and to a label's box. */
const AXIS_TEXT_INSET = 8;
const AXIS_LABEL_INSET = 2;
/** A price label's later lines (the candle's countdown) are dimmer than its first. */
const LABEL_DETAIL_ALPHA = 0.75;
/** Grid labels keep this far from a pane's top and bottom. */
const TICK_EDGE = 6;
/** The fewest pixels between two grid lines on the price and the time axis. */
const MIN_PRICE_GAP = 48;
const MIN_TIME_GAP = 80;
const LABEL_FONT = 11;
/** A line of a price axis label; the label's box adds padding around its lines. */
const LABEL_LINE = 14;
const LABEL_PADDING = 6;
/** Time labels keep this far from the plot's sides, and the crosshair's time label pads its text. */
const TIME_LABEL_MARGIN = 16;
/** The crosshair's time label keeps this far from the time axis' top and bottom. */
const TIME_LABEL_INSET = 4;
const HIT_TOLERANCE = 6;
/** A finger is less precise than a mouse: it reaches this many times as far. */
const TOUCH_HIT_FACTOR = 2;
const HANDLE_RADIUS = 5;
/**
 * A press that travels less than this many pixels is a click: it pans, scales, moves or reshapes
 * nothing, deselects on an empty plot, and leaves a two-anchor draft's second anchor following.
 */
const DRAG_THRESHOLD = 4;
/** A freehand stroke takes a point once the pointer is this many pixels from the last. */
const PATH_STEP = 2;
/** Points a stroke may gather while drawn, as a multiple of what it keeps once simplified. */
const PATH_DRAFT_FACTOR = 4;
/** How far, in pixels, a finished stroke may stray from the points it drops. */
const PATH_TOLERANCE = 0.75;
const CLOSE_TWEEN_MS = 220;
const CANDLE_REVEAL_MS = 430;
const VIEW_TWEEN_MS = 360;
const RIPPLE_MS = 900;
/** The dot at the end of a line view, and how far and how strongly its ripple spreads. */
const LIVE_DOT_RADIUS = 3;
const RIPPLE_REACH = 12;
const RIPPLE_ALPHA = 0.6;
/** The dash of the live price's line, and the crosshair's, finer than a drawing's guides. */
const LIVE_DASH: readonly number[] = [2, 3];
const CROSSHAIR_DASH: readonly number[] = [3, 3];
/** The most one frame may advance; the first frame steps by `FRAME_MS`. */
const MAX_FRAME_MS = 64;
/** A fling's speed (pixels per millisecond) decays with this time constant until it is too slow. */
const FLING_DECAY_MS = 325;
const FLING_STOP = 0.02;
/** A pan flings when released within this many milliseconds of its last move, faster than this. */
const FLING_WINDOW_MS = 80;
const FLING_MIN = 0.25;
/** Moves a fling's speed is measured over. */
const FLING_SAMPLES = 6;
/** Zoom per key press, and per pixel of wheel, trackpad pinch and axis drag. */
const ZOOM_STEP = 1.25;
const WHEEL_ZOOM = 0.002;
const PINCH_ZOOM = 0.01;
const TIME_AXIS_ZOOM = 0.01;
const PRICE_AXIS_ZOOM = 0.005;
/** Pixels per wheel line, for wheels that scroll by lines. */
const WHEEL_LINE = 16;
const UNDO_LIMIT = 50;
/** Changes to one drawing less than this many milliseconds apart (a color dragged) undo as one. */
const EDIT_RUN = 1000;

/** What the legend shows: the bar under the crosshair, or the newest. */
export type LegendState = {
  bar: ChartBar;
  previousClose: number | undefined;
  /** Each indicator's name and values, in the order they were added. */
  indicators: {
    id: string;
    label: string;
    placement: Placement;
    hidden: boolean;
    values: LegendValue[];
  }[];
};

/** Where things are, in CSS pixels, for the controls laid over the canvas. */
export type ChartLayout = {
  priceAxisWidth: number;
  /** The top of each indicator pane below the price, by indicator id. */
  panes: { id: string; top: number }[];
};

/** The view's state that the controls reflect. */
export type ViewState = {
  /** The newest bar is in view, so new bars scroll in. */
  following: boolean;
  /** Every pane's prices fit the view; Auto puts back any scaled by hand. */
  autoScale: boolean;
  /** The selected drawing's id. */
  selected: string | null;
  canUndo: boolean;
};

export type EngineCallbacks = {
  historical?: boolean;
  onReplayAt?: (time: number) => void;
  onReachStart: () => void;
  onLegend: (legend: LegendState | null) => void;
  onLayout: (layout: ChartLayout) => void;
  onViewState: (state: ViewState) => void;
  /** A drawing was added, changed or removed. */
  onDrawingsChange: (drawings: Drawing[]) => void;
  /** A drawing finished with a tool that is not sticky, or Escape left the tool. */
  onToolDone: () => void;
};

type PaneBox = {
  top: number;
  height: number;
  scale: PaneScale;
  format: (value: number) => string;
};

/** The price pane, a strip along its bottom (sharing its box), or an indicator's own pane. */
type Pane =
  | (PaneBox & { kind: "price"; key: typeof PRICE_PANE })
  | (PaneBox & { kind: Exclude<Placement, "overlay">; key: string; instance: Instance });

/** An indicator on the chart: its settings, its definition and the study computing it. */
type Instance = {
  config: IndicatorConfig;
  definition: IndicatorDefinition;
  study: Study;
  label: string;
};

/** A pane's price scale: the range drawn, the range it eases to, and who sets it. */
type PaneScale = { current: Range | null; target: Range | null; auto: boolean };

/** Where a press started, and whether it has since moved past `DRAG_THRESHOLD`. */
type Press = { start: Point; moved: boolean };
/** A press on a drawing, and the selection before it, which a cancelled press returns to. */
type Edit = Press & { id: string; selected: string | null };

type Drag =
  | (Press & { kind: "pan"; right: number; range: Range | null })
  | (Press & { kind: "time-scale"; spacing: number })
  | (Press & { kind: "price-scale"; pane: Pane; range: Range })
  | (Press & { kind: "draw" })
  /** A press while a draft's next anchor follows the pointer: placed where the press ends. */
  | (Press & { kind: "place" })
  | (Edit & { kind: "move"; origin: Anchor; anchors: Anchor[] })
  | (Edit & { kind: "reshape"; anchorIndex: number })
  /** Two fingers: the bar index under their middle stays there as they spread or close. */
  | { kind: "pinch"; distance: number; spacing: number; index: number };

/** A hit on a drawing: the drawing, and the handle under the pointer, if any. */
type Hit = { drawing: Drawing; anchorIndex: number | null };

type Tween = {
  start: number;
  fromRight: number;
  toRight: number;
  fromSpacing: number;
  toSpacing: number;
};

export class ChartEngine {
  private readonly host: HTMLElement;
  private readonly base: HTMLCanvasElement;
  private readonly overlay: HTMLCanvasElement;
  /**
   * Over the price axis, a layer that keeps every touch drag for the chart (scaling prices is a
   * vertical drag), where the plot leaves vertical swipes to the page.
   */
  private readonly axisLayer: HTMLDivElement;
  private readonly baseCtx: CanvasRenderingContext2D;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly callbacks: EngineCallbacks;
  private readonly registry: ChartRegistry;
  private readonly cleanup: (() => void)[] = [];
  private theme: ChartTheme;

  private width = 0;
  private height = 0;
  private dpr = 1;
  private priceAxisWidth = MIN_PRICE_AXIS;

  /** The engine's own copy of the bars: live updates change it in place. */
  private bars: ChartBar[] = [];
  private replayMinute?: number;
  private executions: readonly ExecutionMarker[] = [];
  private legendHeight = 0;
  /** The array the caller last passed, to skip setting the same one again. */
  private source: readonly ChartBar[] | null = null;
  private interval = DEFAULT_INTERVAL;
  private precision = 2;
  /** The series view's type. */
  private series: string;
  private instances: Instance[] = [];
  private indicatorsVersion = 0;
  /** Bumped with every change to the bars, so the legend reports their new values. */
  private barsVersion = 0;
  /** Changes with the bars' times (new history, a bar appended), not a live bar's price: the
   *  time ticks are kept against it. */
  private timesVersion = 0;
  private readonly tickCache = new TickCache();
  /** Each drawing's shape while a base frame is drawn; none between frames, as the view moves. */
  private frameShapes: WeakMap<Drawing, Shape> | null = null;
  private tool: ChartTool = CURSOR;
  private magnet = false;
  private reducedMotion = false;

  private spacing = DEFAULT_SPACING;
  /** The fractional bar index at the plot's right edge. */
  private right = RIGHT_OFFSET;
  /** The price pane first, then strips and indicator panes, as the last frame laid them out. */
  private panes: [Pane, ...Pane[]];
  private readonly scales = new Map<Pane["key"], PaneScale>();
  private snapScales = true;

  private pointer: Point | null = null;
  private pointerType = "mouse";
  private drag: Drag | null = null;
  private readonly touches = new Map<number, Point>();
  private velocity = 0;
  private samples: { x: number; t: number }[] = [];
  private tween: Tween | null = null;

  private drawings: Drawing[] = [];
  private draft: Drawing | null = null;
  /** The draft's anchor that follows the pointer until a click places it. */
  private placing: number | null = null;
  private selected: string | null = null;
  private hovered: string | null = null;
  private history: Drawing[][] = [];
  /** The drawing last changed from its toolbar or settings, and when. */
  private lastEdit: { id: string; at: number } | null = null;

  private candleRevealedAt: number | null = null;
  private closeTween = { from: 0, to: 0, start: 0 };
  private ripple = 0;

  private frameRequest = 0;
  private lastFrame = 0;
  private dirtyBase = true;
  private dirtyOverlay = true;
  /** What each channel last reported; `null` until it reports, or to make it report again. */
  private readonly sent: Record<"legend" | "layout" | "view", string | null> = {
    legend: null,
    layout: null,
    view: null,
  };
  private destroyed = false;

  constructor(
    host: HTMLElement,
    theme: ChartTheme,
    registry: ChartRegistry,
    callbacks: EngineCallbacks,
  ) {
    this.host = host;
    this.theme = theme;
    this.registry = registry;
    this.callbacks = callbacks;
    this.series = defaultSeries(registry);
    this.base = document.createElement("canvas");
    this.overlay = document.createElement("canvas");
    for (const canvas of [this.base, this.overlay]) {
      canvas.style.position = "absolute";
      canvas.style.inset = "0";
      canvas.style.width = "100%";
      canvas.style.height = "100%";
      host.append(canvas);
    }
    this.axisLayer = document.createElement("div");
    Object.assign(this.axisLayer.style, { position: "absolute", top: "0", right: "0" });
    this.axisLayer.style.touchAction = "none";
    this.axisLayer.setAttribute("aria-hidden", "true");
    host.append(this.axisLayer);
    this.base.setAttribute("aria-hidden", "true");
    this.overlay.tabIndex = 0;
    this.overlay.setAttribute("role", "application");
    this.overlay.setAttribute(
      "aria-label",
      "Chart. Drag or use the arrow keys to move through time, scroll or press plus and minus to zoom, End to return to the latest price.",
    );
    const base = this.base.getContext("2d", { alpha: true });
    const overlay = this.overlay.getContext("2d");
    if (!base || !overlay) throw new Error("Canvas 2D is unavailable.");
    this.baseCtx = base;
    this.overlayCtx = overlay;
    this.panes = this.layoutPanes();

    this.reducedMotion = matchesMedia(REDUCED_MOTION);
    this.cleanup.push(
      watchMedia(REDUCED_MOTION, (reduced) => {
        this.reducedMotion = reduced;
        if (reduced) this.candleRevealedAt = null;
        this.invalidate();
      }),
    );

    const resize = new ResizeObserver(() => this.resize());
    resize.observe(host);
    this.cleanup.push(() => resize.disconnect());

    // The plot and the axis layer over it take the same pointer input; a press captures the plot.
    for (const target of [this.overlay, this.axisLayer]) {
      this.listen(target, "pointerdown", (event) => this.onPointerDown(event));
      this.listen(target, "pointermove", (event) => this.onPointerMove(event));
      this.listen(target, "pointerup", (event) => this.onPointerUp(event));
      this.listen(target, "pointercancel", (event) => this.onPointerUp(event, true));
      this.listen(target, "pointerleave", (event) => this.onPointerLeave(event));
      this.listen(target, "wheel", (event) => this.onWheel(event), { passive: false });
      this.listen(target, "dblclick", (event) => this.onDoubleClick(event));
      this.listen(target, "contextmenu", (event) => {
        if (this.tool !== CURSOR || this.draft) event.preventDefault();
        else if (this.callbacks.onReplayAt) {
          const time = this.barAtClientX(event.clientX);
          if (time !== undefined) {
            event.preventDefault();
            this.callbacks.onReplayAt(time);
          }
        }
      });
    }
    this.listen(this.overlay, "keydown", (event) => this.onKey(event));

    // The countdown to the candle's close ticks once a second.
    if (!callbacks.historical) {
      const clock = window.setInterval(() => this.invalidate(false), 1000);
      this.cleanup.push(() => window.clearInterval(clock));
    }

    this.resize();
  }

  selectReplayMinute(time?: number) {
    this.replayMinute = time;
    this.invalidate(false);
  }

  barAtClientX(x: number) {
    const local = x - this.overlay.getBoundingClientRect().left;
    if (local < 0 || local >= this.plotWidth) return undefined;
    return this.bars[Math.round(this.indexAt(local))]?.time;
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.frameRequest);
    for (const dispose of this.cleanup) dispose();
    for (const instance of this.instances) instance.study.dispose?.();
    this.base.remove();
    this.overlay.remove();
    this.axisLayer.remove();
  }

  // Inputs from the component.

  /**
   * New history. While it still holds the newest bar (older bars prepended, bars corrected, or
   * bars that closed while away appended), the view keeps its place, moving on with the newest bar
   * if it showed it; after an empty history (another market or interval) it shows the latest.
   */
  setBars(bars: readonly ChartBar[], intervalSeconds?: number) {
    const changedInterval = intervalSeconds !== undefined && intervalSeconds !== this.interval;
    if (bars === this.source && !changedInterval) return;
    this.source = bars;
    this.barsVersion += 1;
    this.timesVersion += 1;
    const previous = this.bars;
    const last = previous.at(-1)?.time;
    const continues =
      !changedInterval &&
      last !== undefined &&
      (bars[0]?.time ?? Number.POSITIVE_INFINITY) <= last &&
      (bars.at(-1)?.time ?? Number.NEGATIVE_INFINITY) >= last;
    const following = continues && this.isFollowing();
    // The bar on the plot's right edge stays there, by time, whatever was added before it.
    const edge = continues ? timeOfIndex(previous, this.right, this.interval) : null;
    this.bars = bars.slice();
    this.interval = intervalSeconds ?? barInterval(bars);
    if (edge === null) {
      // A new series starts over: the view, and a draft placed on it.
      this.stopMotion();
      this.cancelDraft();
      this.snapScales = true;
      // Fitted afresh, or left empty when there are no bars to fit.
      for (const scale of this.scales.values()) {
        scale.auto = true;
        scale.current = null;
        scale.target = null;
      }
    }
    const newest = bars.at(-1);
    const revealed =
      this.callbacks.historical &&
      continues &&
      last !== undefined &&
      newest?.time === last + this.interval;
    this.candleRevealedAt = revealed && !this.reducedMotion ? performance.now() : null;
    if (
      this.callbacks.historical &&
      continues &&
      newest &&
      newest.time === last &&
      !this.reducedMotion
    ) {
      const now = performance.now();
      this.closeTween = { from: this.shownClose(now), to: newest.close, start: now };
    } else this.settleClose(newest?.close ?? 0);
    for (const instance of this.instances) instance.study.update(this.bars, 0);
    let right = this.latestRight;
    if (edge !== null && last !== undefined) {
      right = indexOfTime(this.bars, edge, this.interval);
      // Following the newest bar, the view moves on by the bars that closed while it was away.
      if (following) right += this.bars.length - 1 - indexOfTime(this.bars, last, this.interval);
      this.shiftIndices(right - this.right);
    }
    if (revealed && following) this.animateView(right, this.spacing);
    else this.setView(right);
  }

  /**
   * Moves the bar indices a gesture or tween holds by `by`, as the view moves: bars added before
   * it, or a new bar it follows.
   */
  private shiftIndices(by: number) {
    const drag = this.drag;
    if (drag?.kind === "pan") drag.right += by;
    else if (drag?.kind === "pinch") drag.index += by;
    if (this.tween) {
      this.tween.fromRight += by;
      this.tween.toRight += by;
    }
  }

  /** A live bar: replaces the newest when `time` matches it, or appends a newer one. */
  update(bar: ChartBar) {
    const bars = this.bars;
    // The first live bar on a market without history starts it.
    if (bars.length === 0) {
      this.setBars([bar]);
      return;
    }
    const now = performance.now();
    const shown = this.shownClose(now);
    const following = this.isFollowing();
    const change = upsertBar(bars, bar);
    if (!change) return;
    this.barsVersion += 1;
    if (change === "appended") {
      this.timesVersion += 1;
      this.interval = barInterval(bars);
      if (following) {
        this.right += 1;
        this.shiftIndices(1);
      }
    }
    if (this.reducedMotion) this.settleClose(bar.close);
    else
      this.closeTween = {
        from: change === "replaced" ? shown : bar.open,
        to: bar.close,
        start: now,
      };
    this.ripple = now;
    const from = Math.max(0, bars.length - 2);
    for (const instance of this.instances) instance.study.update(bars, from);
    this.invalidate();
  }

  setLegendHeight(height: number) {
    if (this.legendHeight === height) return;
    this.legendHeight = height;
    this.invalidate();
  }

  setExecutions(markers: readonly ExecutionMarker[]) {
    this.executions = markers;
    this.invalidate();
  }

  setTheme(theme: ChartTheme) {
    this.theme = theme;
    this.invalidate();
  }

  setPrecision(precision: number) {
    this.precision = precision;
    // The legend formats with it.
    this.refreshLegend();
  }

  /** Redraws and reports the legend again, for a change its key does not capture. */
  private refreshLegend() {
    this.sent.legend = null;
    this.invalidate();
  }

  /** The series view's type; unknown types keep the current view. */
  setSeries(series: string) {
    if (series === this.series || !this.registry.series.has(series)) return;
    this.series = series;
    this.invalidate();
  }

  /**
   * The indicators to show, in order. An indicator whose type and options are unchanged keeps
   * its study and values; a new or changed one computes from the start. Unknown types are left
   * out.
   */
  setIndicators(configs: readonly IndicatorConfig[]) {
    const current = new Map(this.instances.map((instance) => [instance.config.id, instance]));
    const next: Instance[] = [];
    for (const config of configs) {
      const definition = this.registry.indicators.get(config.type);
      if (!definition) continue;
      const existing = current.get(config.id);
      if (
        existing &&
        existing.definition === definition &&
        sameOptions(existing.config.options, config.options)
      ) {
        current.delete(config.id);
        next.push({ ...existing, config });
        continue;
      }
      const options = parseOptions(definition.options, config.options);
      const study = definition.create(options, {
        invalidate: () => this.refreshLegend(),
      });
      study.update(this.bars, 0);
      next.push({
        config,
        definition,
        study,
        label: definition.label(options),
      });
    }
    // Whatever was not carried over is gone, or replaced by a study with new options.
    for (const instance of current.values()) instance.study.dispose?.();
    this.instances = next;
    for (const key of this.scales.keys()) {
      if (key !== PRICE_PANE && !next.some((instance) => instance.config.id === key)) {
        this.scales.delete(key);
      }
    }
    this.indicatorsVersion += 1;
    this.invalidate();
  }

  /** The cursor, or a drawing tool's type. */
  setTool(tool: ChartTool) {
    if (tool === this.tool) return;
    this.tool = tool;
    this.cancelDraft();
    if (tool !== CURSOR) this.select(null);
    this.updateCursor();
    this.invalidate();
  }

  setMagnet(magnet: boolean) {
    this.magnet = magnet;
  }

  /** Hides every drawing, or shows every hidden one, as one step to undo. */
  setDrawingsHidden(hidden: boolean) {
    if (this.drawings.every((drawing) => (drawing.hidden === true) === hidden)) return;
    this.commit(this.drawings.map((drawing) => withHidden(drawing, hidden)));
  }

  /** Drawings from the caller; ignored when they are the ones the engine last reported. */
  setDrawings(drawings: readonly Drawing[]) {
    if (drawings === this.drawings) return;
    this.drawings = drawings.slice();
    // Another market's drawings: a draft on the last ones goes with them.
    this.cancelDraft();
    this.releaseSelection();
    this.history = [];
    this.lastEdit = null;
    this.invalidate();
  }

  /** Changes a drawing's options, color or visibility, as one step to undo with any just before. */
  updateDrawing(id: string, change: ChartItemChange) {
    const drawing = this.drawingById(id);
    const tool = drawing && this.toolOf(drawing);
    if (!tool) return;
    const now = performance.now();
    const run = this.lastEdit?.id === id && now - this.lastEdit.at < EDIT_RUN;
    this.commit(
      this.withDrawing(id, (item) => changeItem(item, change, tool.options)),
      !run,
    );
    this.lastEdit = { id, at: now };
  }

  removeDrawing(id: string) {
    if (!this.drawings.some((drawing) => drawing.id === id)) return;
    this.commit(this.drawings.filter((drawing) => drawing.id !== id));
  }

  clearDrawings() {
    if (this.drawings.length > 0) this.commit([]);
  }

  undo() {
    // A drawing being moved settles first, so what is undone is a whole step.
    this.settleEdit();
    const previous = this.history.pop();
    if (!previous) return;
    this.drawings = previous;
    this.selected = null;
    this.lastEdit = null;
    this.callbacks.onDrawingsChange(this.drawings);
    this.invalidate();
  }

  scrollToLatest() {
    this.animateView(this.latestRight, this.spacing);
  }

  resetPriceScale() {
    for (const scale of this.scales.values()) scale.auto = true;
    this.invalidate();
  }

  /** Zooms by `factor` around the plot's right edge, or the newest bar when it is in view. */
  private zoom(factor: number) {
    const spacing = clampSpacing(this.spacing * factor);
    const index = this.isFollowing() ? this.bars.length - 1 : this.right;
    this.animateView(this.rightFor(index, this.xOf(index), spacing), spacing);
  }

  focus() {
    this.overlay.focus({ preventScroll: true });
  }

  // Geometry.

  /** The view's right edge when the newest bar is in view, with room after it. */
  private get latestRight() {
    return this.bars.length - 1 + RIGHT_OFFSET;
  }

  private get plotWidth() {
    return Math.max(0, this.width - this.priceAxisWidth);
  }

  private get plotHeight() {
    return Math.max(0, this.height - TIME_AXIS_HEIGHT);
  }

  private xOf(index: number) {
    return xOfIndex(index, this.right, this.plotWidth, this.spacing);
  }

  private indexAt(x: number) {
    return indexOfX(x, this.right, this.plotWidth, this.spacing);
  }

  /** The `right` that puts bar `index` at `x` with bars `spacing` apart. */
  private rightFor(index: number, x: number, spacing: number) {
    return rightFor(index, x, this.plotWidth, spacing);
  }

  /** Whether `y` is within `pane`'s box. */
  private contains(pane: Pane, y: number) {
    return y >= pane.top && y <= pane.top + pane.height;
  }

  private visible(): { from: number; to: number } {
    const left = Math.floor(this.indexAt(0));
    const right = Math.ceil(this.indexAt(this.plotWidth));
    return {
      from: Math.max(0, left),
      to: Math.min(this.bars.length - 1, right),
    };
  }

  private isFollowing() {
    const last = this.bars.length - 1;
    return last >= 0 && this.xOf(last) <= this.plotWidth + this.spacing / 2 && this.xOf(last) >= 0;
  }

  private yOf(pane: Pane, value: number) {
    const range = pane.scale.current;
    if (!range) return pane.top + pane.height / 2;
    return pane.top + ((range.max - value) / (range.max - range.min)) * pane.height;
  }

  private valueAt(pane: Pane, y: number) {
    const range = pane.scale.current;
    if (!range) return 0;
    return range.max - ((y - pane.top) / pane.height) * (range.max - range.min);
  }

  private priceFormat = (value: number) => formatPrice(value, this.precision);

  /** The newest close as drawn: it eases from the previous price to the live one. */
  private shownClose(now: number) {
    const { from, to, start } = this.closeTween;
    if (!start) return to;
    const progress = (now - start) / CLOSE_TWEEN_MS;
    return progress >= 1 ? to : from + (to - from) * easeOut(progress);
  }

  /** The newest close, shown at `close` at once rather than easing to it. */
  private settleClose(close: number) {
    this.closeTween = { from: close, to: close, start: 0 };
  }

  /** The label font, in a `weight` when given. */
  private font(weight?: number) {
    return `${weight ?? ""} ${LABEL_FONT}px ${this.theme.font}`.trim();
  }

  /** Keeps at least a few bars on screen, whatever the scroll. */
  private clamp() {
    const last = this.bars.length - 1;
    const span = this.plotWidth / this.spacing;
    const min = Math.min(2, last);
    const max = Math.max(min, last - 2 + span);
    this.right = clamp(this.right, min, max);
  }

  private scale(key: Pane["key"]): PaneScale {
    let scale = this.scales.get(key);
    if (!scale) {
      scale = { current: null, target: null, auto: true };
      this.scales.set(key, scale);
    }
    return scale;
  }

  /** The current series view. */
  private seriesView() {
    return this.registry.series.get(this.series);
  }

  private get pricePane(): Pane {
    return this.panes[0];
  }

  private placed(placement: Placement) {
    return this.instances.filter((instance) => instance.definition.placement === placement);
  }

  /** The price pane, a strip per strip indicator along its bottom, then each indicator pane. */
  private layoutPanes(): [Pane, ...Pane[]] {
    const own = this.placed("pane");
    const height = this.plotHeight;
    let paneHeight = clamp(height * PANE_SHARE, MIN_PANE, MAX_PANE);
    if (height - own.length * paneHeight < ROOMY_PRICE) {
      paneHeight = Math.max(MIN_SQUEEZED, (height - ROOMY_PRICE) / Math.max(1, own.length));
    }
    let priceHeight = Math.max(MIN_SQUEEZED, height - own.length * paneHeight);
    // Too short even for the squeezed sizes: every pane takes an equal share, so none leaves the
    // plot.
    if (priceHeight + own.length * paneHeight > height) {
      paneHeight = height / (own.length + 1);
      priceHeight = paneHeight;
    }
    const studyPane = (instance: Instance, top: number, height: number): Pane => ({
      key: instance.config.id,
      kind: instance.definition.placement === "strip" ? "strip" : "pane",
      top,
      height,
      scale: this.scale(instance.config.id),
      format: instance.study.scale?.format ?? formatValue,
      instance,
    });
    // Strips share one box at the bottom of the price pane, each on its own scale.
    const strip = priceHeight * STRIP_SHARE;
    return [
      {
        key: PRICE_PANE,
        kind: "price",
        top: 0,
        height: priceHeight,
        scale: this.scale(PRICE_PANE),
        format: this.priceFormat,
      },
      ...this.placed("strip").map((instance) => studyPane(instance, priceHeight - strip, strip)),
      ...own.map((instance, index) =>
        studyPane(instance, priceHeight + index * paneHeight, paneHeight),
      ),
    ];
  }

  /** What an indicator shows for bars `from` to `to`; nothing while it is hidden. */
  private studyRange(instance: Instance, from: number, to: number): Range | null {
    if (instance.config.hidden) return null;
    const { study } = instance;
    return study.range ? study.range(from, to) : plotsRange(study.plots, from, to);
  }

  /** Sets each pane's target range from what is visible, and eases the drawn ranges to it. */
  private updateScales(dt: number): boolean {
    const { from, to } = this.visible();
    const lastClose = this.shownClose(performance.now());
    const hasStrip = this.panes.some((pane) => pane.kind === "strip");
    let moving = false;
    for (const pane of this.panes) {
      const scale = pane.scale;
      if (scale.auto) {
        let range: Range | null = null;
        if (pane.kind === "price") {
          range = this.seriesView()?.range(this.bars, from, to, lastClose) ?? null;
          for (const overlay of this.placed("overlay")) {
            range = union(range, this.studyRange(overlay, from, to));
          }
          // An intraminute execution can sit outside all previously closed candles.
          for (const mark of this.executions) {
            const x = this.xOf(indexOfTime(this.bars, mark.time, this.interval));
            if (x >= 0 && x <= this.plotWidth)
              range = union(range, { min: mark.price, max: mark.price });
          }
          // The prices stay clear of the strips along the pane's bottom.
          if (range)
            range = widen(
              range,
              clamp(this.legendHeight / pane.height, PRICE_HEADROOM, 0.46),
              hasStrip ? STRIP_SHARE + STRIP_GAP : PRICE_FOOTROOM,
            );
        } else {
          const fixed = pane.instance.study.scale?.range;
          range = fixed ?? this.studyRange(pane.instance, from, to);
          // A strip grows up from its base; a pane keeps a margin on both sides.
          if (range && !fixed)
            range =
              pane.kind === "strip"
                ? widen(range, STRIP_HEADROOM, 0)
                : widen(range, PANE_MARGIN, PANE_MARGIN);
        }
        if (range) scale.target = range;
      }
      if (!scale.target) continue;
      if (!scale.current || this.snapScales || this.reducedMotion || !scale.auto) {
        scale.current = { ...scale.target };
      } else {
        const min = approach(scale.current.min, scale.target.min, dt);
        const max = approach(scale.current.max, scale.target.max, dt);
        scale.current = { min, max };
        if (min !== scale.target.min || max !== scale.target.max) moving = true;
      }
    }
    this.snapScales = false;
    return moving;
  }

  // Rendering.

  /** Marks the base layer (data and drawings) and the overlay (crosshair, labels) for redraw. */
  private invalidate(base = true) {
    if (base) this.dirtyBase = true;
    this.dirtyOverlay = true;
    this.schedule();
  }

  private schedule() {
    if (this.frameRequest || this.destroyed) return;
    this.frameRequest = requestAnimationFrame((time) => this.render(time));
  }

  private resize() {
    const rect = this.host.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (rect.width === this.width && rect.height === this.height && dpr === this.dpr) return;
    this.width = rect.width;
    this.height = rect.height;
    this.dpr = dpr;
    for (const canvas of [this.base, this.overlay]) {
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      // Exactly its own pixels, so a pane a fraction of a pixel wide never stretches it.
      canvas.style.width = `${canvas.width / dpr}px`;
      canvas.style.height = `${canvas.height / dpr}px`;
    }
    this.clamp();
    this.invalidate();
    this.checkReachStart();
    // Draw in the same frame as the resize, so the canvas never shows stretched.
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = 0;
    this.render(performance.now());
  }

  private render(time: number) {
    this.frameRequest = 0;
    if (this.destroyed || this.width === 0 || this.height === 0) return;
    const dt = this.lastFrame ? Math.min(MAX_FRAME_MS, time - this.lastFrame) : FRAME_MS;
    this.lastFrame = time;
    // Whether the next frame must draw again: the base layer, or only the overlay.
    let baseMoving = false;
    let overlayMoving = false;

    if (this.tween) {
      const progress = (time - this.tween.start) / VIEW_TWEEN_MS;
      const eased = easeOut(progress);
      const { fromRight, toRight, fromSpacing, toSpacing } = this.tween;
      this.spacing = fromSpacing + (toSpacing - fromSpacing) * eased;
      this.right = fromRight + (toRight - fromRight) * eased;
      if (progress >= 1) this.tween = null;
      this.clamp();
      this.dirtyBase = true;
      baseMoving = !!this.tween;
      this.checkReachStart();
    } else if (this.velocity !== 0 && !this.drag) {
      this.right -= (this.velocity * dt) / this.spacing;
      this.velocity *= Math.exp(-dt / FLING_DECAY_MS);
      if (Math.abs(this.velocity) < FLING_STOP) this.velocity = 0;
      const before = this.right;
      this.clamp();
      if (before !== this.right) this.velocity = 0;
      this.dirtyBase = true;
      baseMoving = this.velocity !== 0;
      this.checkReachStart();
    }
    if (this.candleRevealedAt !== null) {
      this.dirtyBase = true;
      if (time - this.candleRevealedAt >= CANDLE_REVEAL_MS) this.candleRevealedAt = null;
      else baseMoving = true;
    }
    if (this.closeTween.start && time - this.closeTween.start < CLOSE_TWEEN_MS + FRAME_MS) {
      this.dirtyBase = true;
      baseMoving = true;
    }
    if (this.rippleProgress(time) !== null) {
      this.dirtyOverlay = true;
      overlayMoving = !this.reducedMotion;
    }

    if (this.dirtyBase) {
      this.panes = this.layoutPanes();
      if (this.updateScales(dt)) baseMoving = true;
      this.fitPriceAxis();
      this.drawBase(time);
      this.dirtyBase = false;
      this.dirtyOverlay = true;
      this.emitLayout();
    }
    if (this.dirtyOverlay) {
      this.drawOverlay(time);
      this.dirtyOverlay = false;
      this.emitLegend();
    }
    this.emitViewState();
    // After the base, whose labels can change the price axis's width that the axis layer follows.
    this.updateTouch();
    if (baseMoving) this.dirtyBase = true;
    if (overlayMoving) this.dirtyOverlay = true;
    if (baseMoving || overlayMoving) this.schedule();
    else this.lastFrame = 0;
  }

  /** Widens the price axis to its longest label; it narrows only when far too wide. */
  private fitPriceAxis() {
    const ctx = this.baseCtx;
    ctx.font = this.font();
    let widest = 0;
    // Strips put no labels on the axis.
    for (const pane of this.panes) {
      const range = pane.scale.current;
      if (!range || pane.kind === "strip") continue;
      for (const value of [range.min, range.max]) {
        widest = Math.max(widest, ctx.measureText(pane.format(value)).width);
      }
    }
    const needed = Math.max(MIN_PRICE_AXIS, Math.ceil(widest + PRICE_AXIS_PADDING));
    if (needed > this.priceAxisWidth || needed < this.priceAxisWidth - PRICE_AXIS_SLACK) {
      this.priceAxisWidth = needed;
      this.clamp();
      this.checkReachStart();
    }
  }

  private frame(ctx: CanvasRenderingContext2D, pane: Pane, now: number): Frame {
    const { from, to } = this.visible();
    return {
      ctx,
      dpr: this.dpr,
      theme: this.theme,
      bars: this.bars,
      from,
      to,
      barSpacing: this.spacing,
      x: (index) => this.xOf(index),
      top: pane.top,
      height: pane.height,
      width: this.plotWidth,
      y: (value) => this.yOf(pane, value),
      lastClose: this.shownClose(now),
      candleReveal:
        this.candleRevealedAt === null
          ? 1
          : easeOut(Math.max(0, Math.min(1, (now - this.candleRevealedAt) / CANDLE_REVEAL_MS))),
    };
  }

  private drawBase(now: number) {
    // Hovering and drawing share each drawing's shape for the frame.
    this.frameShapes = new WeakMap();
    // Drawings or the view may have changed under a still mouse.
    this.rehover();
    const ctx = this.baseCtx;
    const { dpr, theme } = this;
    const plotWidth = this.plotWidth;
    const plotHeight = this.plotHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.font = this.font();
    const hair = 1 / dpr;
    const line = (value: number) => hairline(value, dpr);

    // Grid: time ticks across every pane, price ticks per pane.
    const ticks = this.timeTicks();
    ctx.beginPath();
    for (const tick of ticks) {
      // Ticks reach a bar past each edge, for labels that straddle it; their lines stay inside.
      const at = this.xOf(tick.index);
      if (at < 0 || at > plotWidth) continue;
      const x = line(at);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, plotHeight);
    }
    const labels: { pane: Pane; value: number }[] = [];
    for (const pane of this.panes) {
      if (pane.kind === "strip" || !pane.scale.current) continue;
      const range = pane.scale.current;
      const step = priceStep(
        range.max - range.min,
        pane.height,
        MIN_PRICE_GAP,
        pane.kind === "price" ? this.precision : STUDY_PRECISION,
      );
      // Some indicators label their own levels, such as RSI's 30 and 70.
      const own = pane.kind === "price" ? undefined : pane.instance.study.scale?.ticks;
      for (const value of own ?? priceTicks(range, step)) {
        const y = this.yOf(pane, value);
        if (y < pane.top + TICK_EDGE || y > pane.top + pane.height - TICK_EDGE) continue;
        ctx.moveTo(0, line(y));
        ctx.lineTo(plotWidth, line(y));
        labels.push({ pane, value });
      }
    }
    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = hair;
    ctx.stroke();

    // Panes, clipped to their boxes so nothing spills into a neighbour. Strips go first, under
    // the price they share a box with.
    const order = [...this.panes].sort(
      (a, b) => Number(b.kind === "strip") - Number(a.kind === "strip"),
    );
    for (const pane of order) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, pane.top, plotWidth, pane.height);
      ctx.clip();
      const frame = this.frame(ctx, pane, now);
      if (pane.kind === "price") {
        this.seriesView()?.draw(frame);
        for (const overlay of this.placed("overlay")) this.drawStudy(overlay, frame, pane);
        this.drawDrawings(ctx);
        for (const mark of this.executions) {
          const { x, y } = this.pointOf(mark, pane);
          if (x < 0 || x > plotWidth || !this.contains(pane, y)) continue;
          const top = clamp(
            y + (mark.label === "Entry" ? 14 : -32),
            pane.top,
            pane.top + pane.height - 18,
          );
          const width = ctx.measureText(mark.label).width + 10;
          const left = clamp(x - width / 2, 0, plotWidth - width);
          ctx.strokeStyle = theme.foreground;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, top + 9);
          ctx.stroke();
          ctx.fillStyle = theme.foreground;
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fill();
          labelBox(ctx, left, top, width, 18, theme.foreground);
          ctx.fillStyle = theme.background;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(mark.label, left + width / 2, top + 9);
        }
      } else {
        this.drawStudy(pane.instance, frame, pane);
      }
      ctx.restore();
    }

    // Borders: between panes, above the time axis, left of the price axis.
    ctx.beginPath();
    for (const pane of this.panes) {
      if (pane.kind !== "pane") continue;
      ctx.moveTo(0, line(pane.top));
      ctx.lineTo(this.width, line(pane.top));
    }
    ctx.moveTo(0, line(plotHeight));
    ctx.lineTo(this.width, line(plotHeight));
    ctx.moveTo(line(plotWidth), 0);
    ctx.lineTo(line(plotWidth), plotHeight);
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = hair;
    ctx.stroke();

    // Axis labels.
    ctx.fillStyle = theme.text;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    for (const { pane, value } of labels) {
      ctx.fillText(pane.format(value), plotWidth + AXIS_TEXT_INSET, this.yOf(pane, value));
    }
    ctx.textAlign = "center";
    for (const tick of ticks) {
      const x = this.xOf(tick.index);
      if (x < TIME_LABEL_MARGIN || x > plotWidth - TIME_LABEL_MARGIN) continue;
      ctx.fillStyle = tick.weight > 1 ? theme.foreground : theme.text;
      ctx.fillText(tick.label, x, plotHeight + TIME_AXIS_HEIGHT / 2);
    }
    this.frameShapes = null;
  }

  private timeTicks() {
    const from = Math.floor(this.indexAt(0)) - 1;
    const to = Math.ceil(this.indexAt(this.plotWidth)) + 1;
    if (this.bars.length === 0) return [];
    return timeTicks({
      from,
      to: this.callbacks.historical ? Math.min(to, this.bars.length - 1) : to,
      utc: this.callbacks.historical ?? false,
      timeAt: (index) => timeOfIndex(this.bars, index, this.interval),
      interval: this.interval,
      barSpacing: this.spacing,
      minGap: MIN_TIME_GAP,
      cache: { into: this.tickCache, version: this.timesVersion },
    });
  }

  private paint(instance: Instance, pane: Pane): Paint {
    return paintOf(this.theme, instance.config.color, pane.format);
  }

  private drawStudy(instance: Instance, frame: Frame, pane: Pane) {
    if (instance.config.hidden) return;
    const { study } = instance;
    const paint = this.paint(instance, pane);
    drawPlots(frame, study.plots, paint);
    if (study.draw) {
      frame.ctx.save();
      study.draw(frame, paint);
      frame.ctx.restore();
    }
  }

  /** An anchor on the plot, in CSS pixels. */
  private pointOf(anchor: Anchor, pane: Pane): Point {
    return {
      x: this.xOf(indexOfTime(this.bars, anchor.time, this.interval)),
      y: this.yOf(pane, anchor.price),
    };
  }

  private toolOf(drawing: Drawing) {
    return this.registry.drawings.get(drawing.type);
  }

  private drawingById(id: string | null) {
    return id === null ? undefined : this.drawings.find((drawing) => drawing.id === id);
  }

  /** The drawings with the one of `id` replaced by `change` of it. */
  private withDrawing(id: string, change: (drawing: Drawing) => Drawing): Drawing[] {
    return this.drawings.map((drawing) => (drawing.id === id ? change(drawing) : drawing));
  }

  /** A drawing as its tool sees it on the price pane, once per base frame while one is drawn. */
  private shapeOf(drawing: Drawing): Shape {
    const cached = this.frameShapes?.get(drawing);
    if (cached) return cached;
    const shape = {
      points: drawing.anchors.map((anchor) => this.pointOf(anchor, this.pricePane)),
      anchors: drawing.anchors,
      options: drawing.options,
    };
    this.frameShapes?.set(drawing, shape);
    return shape;
  }

  /** Whether there are bars, which drawings' anchors and the crosshair are placed against. */
  private hasBars() {
    return this.bars.length > 0;
  }

  private drawDrawings(ctx: CanvasRenderingContext2D) {
    const pane = this.pricePane;
    if (!this.hasBars()) return;
    const all = this.draft ? [...this.drawings, this.draft] : this.drawings;
    ctx.font = this.font();
    for (const drawing of all) {
      const tool = this.toolOf(drawing);
      if (!tool || drawing.hidden) continue;
      const shape = this.shapeOf(drawing);
      const emphasis = drawing.id === this.selected || drawing.id === this.hovered;
      const color = chartColor(this.theme, drawing.color);
      ctx.save();
      tool.draw(shape, {
        ctx,
        width: this.plotWidth,
        height: pane.height,
        theme: this.theme,
        color,
        format: this.priceFormat,
        emphasis,
      });
      ctx.restore();
      if ((drawing.id === this.selected || drawing === this.draft) && tool.anchors !== "path") {
        for (const point of shape.points) {
          ctx.beginPath();
          ctx.arc(point.x, point.y, HANDLE_RADIUS, 0, Math.PI * 2);
          ctx.fillStyle = this.theme.background;
          ctx.fill();
          ctx.lineWidth = LINE_WIDTH;
          ctx.strokeStyle = color;
          ctx.stroke();
        }
      }
    }
  }

  private drawOverlay(now: number) {
    const ctx = this.overlayCtx;
    const { dpr, theme } = this;
    const plotWidth = this.plotWidth;
    const plotHeight = this.plotHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.font = this.font(500);
    const price = this.pricePane;
    const last = this.bars.at(-1);
    const hair = 1 / dpr;
    const ripple = this.seriesView()?.ripple ?? false;

    // The live price: a dashed line, its label on the axis, and the time left in the candle.
    if (price.scale.current && last) {
      const close = this.shownClose(now);
      const y = this.yOf(price, close);
      const color = closedUp({ open: last.open, close }) ? theme.up : theme.down;
      if (this.contains(price, y)) {
        rule({ ctx, dpr, width: plotWidth }, y, color, { dash: LIVE_DASH });
        const x = this.xOf(this.bars.length - 1);
        if (ripple && x <= plotWidth) this.liveDot(ctx, price, x, y, now);
        const left = (last.time + this.interval) * 1000 - Date.now();
        this.axisLabel(
          ctx,
          price,
          y,
          this.callbacks.historical
            ? [this.priceFormat(close)]
            : [this.priceFormat(close), countdown(left)],
          color,
          theme.background,
        );
      }
    }

    if (this.replayMinute !== undefined) {
      const x = this.xOf(indexOfTime(this.bars, this.replayMinute, this.interval));
      if (x >= 0 && x < plotWidth) {
        ctx.save();
        ctx.fillStyle = theme.foreground;
        ctx.globalAlpha = 0.12;
        ctx.fillRect(x - this.spacing / 2, 0, this.spacing, plotHeight);
        ctx.globalAlpha = 1;
        ctx.setLineDash(CROSSHAIR_DASH);
        ctx.strokeStyle = theme.foreground;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotHeight);
        ctx.stroke();
        ctx.restore();
      }
    }

    // The crosshair: on the bar under the pointer, across every pane.
    const pointer = this.pointer;
    const index = this.crosshairIndex();
    if (pointer && index !== null) {
      const x = hairline(this.xOf(index), dpr);
      const pane = this.paneAt(pointer.y);
      const y = hairline(pointer.y, dpr);
      ctx.save();
      ctx.setLineDash(CROSSHAIR_DASH);
      ctx.strokeStyle = theme.crosshair;
      ctx.lineWidth = hair;
      ctx.beginPath();
      // The bar under the pointer can sit past the plot's right edge, by up to half a bar.
      if (x <= plotWidth) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, plotHeight);
      }
      ctx.moveTo(0, y);
      ctx.lineTo(plotWidth, y);
      ctx.stroke();
      ctx.restore();
      // A pane without a range yet (an indicator still hidden) has no value to show.
      if (pane?.scale.current) {
        this.axisLabel(
          ctx,
          pane,
          pointer.y,
          [pane.format(this.valueAt(pane, pointer.y))],
          theme.label,
          theme.foreground,
        );
      }
      const time = timeOfIndex(this.bars, index, this.interval);
      const text = formatCrosshairTime(time, this.interval, this.callbacks.historical);
      const width = ctx.measureText(text).width + TIME_LABEL_MARGIN;
      const left = clamp(this.xOf(index) - width / 2, 0, plotWidth - width);
      const height = TIME_AXIS_HEIGHT - TIME_LABEL_INSET * 2;
      labelBox(ctx, left, plotHeight + TIME_LABEL_INSET, width, height, theme.label);
      ctx.fillStyle = theme.foreground;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(text, left + width / 2, plotHeight + TIME_AXIS_HEIGHT / 2);
    }
  }

  /** A label on the price axis beside `pane`, at `y`, with one or two lines. */
  private axisLabel(
    ctx: CanvasRenderingContext2D,
    pane: Pane,
    y: number,
    lines: string[],
    background: string,
    color: string,
  ) {
    const height = lines.length * LABEL_LINE + LABEL_PADDING;
    // The first line is centered on `y`.
    const first = (LABEL_LINE + LABEL_PADDING) / 2;
    // Kept beside its pane, off the boundary and the labels of the pane next to it.
    const top = Math.max(pane.top, Math.min(pane.top + pane.height - height, y - first));
    const width = this.priceAxisWidth - AXIS_LABEL_INSET * 2;
    labelBox(ctx, this.plotWidth + AXIS_LABEL_INSET, top, width, height, background);
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    lines.forEach((text, index) => {
      ctx.globalAlpha = index === 0 ? 1 : LABEL_DETAIL_ALPHA;
      ctx.fillText(text, this.plotWidth + AXIS_TEXT_INSET, top + first + index * LABEL_LINE);
    });
    ctx.globalAlpha = 1;
  }

  private paneAt(y: number): Pane | undefined {
    // Strips share the price pane's box and read as part of it.
    return this.panes.find((pane) => pane.kind !== "strip" && this.contains(pane, y));
  }

  /** How far the newest tick's ripple has spread, from 0 to 1, or null when none is spreading. */
  private rippleProgress(now: number): number | null {
    const age = now - this.ripple;
    if (!this.ripple || age >= RIPPLE_MS || !this.seriesView()?.ripple) return null;
    return age / RIPPLE_MS;
  }

  /** The point a line view ends in, rippling out as each tick lands, within its pane. */
  private liveDot(ctx: CanvasRenderingContext2D, pane: Pane, x: number, y: number, now: number) {
    const { foreground } = this.theme;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, pane.top, this.plotWidth, pane.height);
    ctx.clip();
    const t = this.reducedMotion ? null : this.rippleProgress(now);
    if (t !== null) {
      ctx.beginPath();
      ctx.arc(x, y, LIVE_DOT_RADIUS + RIPPLE_REACH * easeOut(t), 0, Math.PI * 2);
      ctx.strokeStyle = foreground;
      ctx.globalAlpha = RIPPLE_ALPHA * (1 - t);
      ctx.lineWidth = LINE_WIDTH;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.beginPath();
    ctx.arc(x, y, LIVE_DOT_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = foreground;
    ctx.fill();
    ctx.restore();
  }

  /**
   * The drawing under a still mouse with the cursor tool, found again as the pointer, the drawings
   * or the view change. Whether it changed; a press in progress keeps it.
   */
  private rehover(): boolean {
    if (this.drag) return false;
    const point = this.pointer;
    const hovered =
      point && this.tool === CURSOR && this.pointerType === "mouse" && this.region(point) === "plot"
        ? (this.hitDrawing(point)?.drawing.id ?? null)
        : null;
    if (hovered === this.hovered) return false;
    this.hovered = hovered;
    this.updateCursor();
    return true;
  }

  /** The bar the crosshair is on, or `null` while it is hidden, which a finger panning hides. */
  private crosshairIndex(): number | null {
    const pointer = this.pointer;
    if (!pointer || !this.hasBars() || this.region(pointer) !== "plot" || this.isPanning()) {
      return null;
    }
    const index = Math.round(this.indexAt(pointer.x));
    return this.callbacks.historical && index >= this.bars.length ? null : index;
  }

  private isPanning() {
    return this.drag?.kind === "pan" && this.drag.moved && this.pointerType !== "mouse";
  }

  // Reports to the component, only when something changed.

  /** Whether `key` differs from what `channel` last reported, which it then becomes. */
  private changed(channel: keyof ChartEngine["sent"], key: string) {
    if (this.sent[channel] === key) return false;
    this.sent[channel] = key;
    return true;
  }

  private emitLegend() {
    // Without a crosshair the legend shows the newest bar.
    const last = this.bars.length - 1;
    const hovered = this.crosshairIndex();
    const index = hovered === null ? last : clamp(hovered, 0, last);
    const bar = this.bars[index];
    // Values that follow the view rather than a bar (a visible range profile) change with it.
    const { from, to } = this.visible();
    const key = bar ? `${index}:${this.indicatorsVersion}:${this.barsVersion}:${from}:${to}` : "";
    if (!this.changed("legend", key)) return;
    if (!bar) {
      this.callbacks.onLegend(null);
      return;
    }
    this.callbacks.onLegend({
      bar,
      previousClose: this.bars[index - 1]?.close,
      indicators: this.instances.map((instance) => ({
        id: instance.config.id,
        label: instance.label,
        placement: instance.definition.placement,
        hidden: instance.config.hidden ?? false,
        values: instance.config.hidden ? [] : this.legendValues(instance, index),
      })),
    });
  }

  private legendValues(instance: Instance, index: number): LegendValue[] {
    const pane =
      this.panes.find((item) => item.kind !== "price" && item.instance === instance) ??
      this.pricePane;
    const { study } = instance;
    const paint = this.paint(instance, pane);
    return study.legend ? study.legend(index, paint) : plotsLegend(study.plots, index, paint);
  }

  private emitLayout() {
    const layout: ChartLayout = {
      priceAxisWidth: this.priceAxisWidth,
      panes: this.panes
        .filter((pane) => pane.kind === "pane")
        .map((pane) => ({ id: pane.key, top: pane.top })),
    };
    if (this.changed("layout", JSON.stringify(layout))) this.callbacks.onLayout(layout);
  }

  private emitViewState() {
    const state: ViewState = {
      following: this.bars.length === 0 || this.isFollowing(),
      autoScale: this.panes.every((pane) => pane.scale.auto),
      selected: this.selected,
      canUndo: this.history.length > 0,
    };
    if (this.changed("view", JSON.stringify(state))) this.callbacks.onViewState(state);
  }

  private checkReachStart() {
    if (this.bars.length > 0 && this.indexAt(0) < REACH_START_BARS) this.callbacks.onReachStart();
  }

  // View changes.

  /** Moves the view to `right` and `spacing` at once. */
  private setView(right: number, spacing = this.spacing) {
    this.right = right;
    this.spacing = spacing;
    this.clamp();
    this.invalidate();
    this.checkReachStart();
  }

  /** Stops a fling or a glide, for a view the person takes over. */
  private stopMotion() {
    this.velocity = 0;
    this.tween = null;
  }

  private animateView(right: number, spacing: number) {
    this.stopMotion();
    if (this.reducedMotion) {
      this.setView(right, spacing);
      return;
    }
    this.tween = {
      start: performance.now(),
      fromRight: this.right,
      toRight: right,
      fromSpacing: this.spacing,
      toSpacing: spacing,
    };
    this.invalidate();
  }

  /** Zooms to `spacing`, keeping bar `index` (the one at `x` by default) at `x`. */
  private zoomAt(x: number, spacing: number, index = this.indexAt(x)) {
    const next = clampSpacing(spacing);
    this.setView(this.rightFor(index, x, next), next);
  }

  private panBy(dx: number) {
    this.setView(this.right - dx / this.spacing);
  }

  // Drawings.

  /**
   * The data point under `point` in the price pane. An anchor placed by hand (`snap`) takes a bar's
   * time and, with the magnet, its nearest price; a freehand point or a whole drawing's move
   * follows the pointer as it is.
   */
  private anchorAt(point: Point, snap = true): Anchor {
    const pane = this.pricePane;
    const raw = this.indexAt(point.x);
    const index = snap ? Math.round(raw) : raw;
    let price = this.valueAt(pane, clamp(point.y, pane.top, pane.top + pane.height));
    const bar = this.bars[Math.round(raw)];
    if (snap && this.magnet && bar) {
      const candidates = [bar.open, bar.high, bar.low, bar.close];
      price = candidates.reduce((best, value) =>
        Math.abs(value - price) < Math.abs(best - price) ? value : best,
      );
    }
    return { time: timeOfIndex(this.bars, index, this.interval), price };
  }

  /** The drawing under `point`, the selected one's handles first, then the topmost drawing. */
  private hitDrawing(point: Point): Hit | null {
    const pane = this.pricePane;
    if (!this.hasBars() || !this.contains(pane, point.y)) return null;
    const tolerance =
      this.pointerType === "mouse" ? HIT_TOLERANCE : HIT_TOLERANCE * TOUCH_HIT_FACTOR;
    const selected = this.drawingById(this.selected);
    if (selected && this.toolOf(selected)?.anchors !== "path") {
      const anchorIndex = this.shapeOf(selected).points.findIndex(
        (handle) => distance(handle, point) <= HANDLE_RADIUS + tolerance,
      );
      if (anchorIndex >= 0) return { drawing: selected, anchorIndex };
    }
    const area = { width: this.plotWidth, height: pane.height };
    const drawing = this.drawings.findLast((item) => {
      const tool = this.toolOf(item);
      return !!tool && !item.hidden && tool.hit(this.shapeOf(item), point, tolerance, area);
    });
    return drawing ? { drawing, anchorIndex: null } : null;
  }

  private select(id: string | null) {
    if (id === this.selected) return;
    this.selected = id;
    this.invalidate();
  }

  /** Lets go of the selected drawing once it is removed or hidden. */
  private releaseSelection() {
    const selected = this.drawingById(this.selected);
    if (!selected || selected.hidden) this.selected = null;
  }

  /** Keeps the drawings as they are, as the step an undo returns to. */
  private checkpoint() {
    this.lastEdit = null;
    this.history.push(this.drawings);
    if (this.history.length > UNDO_LIMIT) this.history.shift();
  }

  /** Replaces the drawings, keeping the previous set for undo unless told not to, and reports them. */
  private commit(drawings: Drawing[], checkpoint = true) {
    // A move or reshape still held ends first, so the edit lands after it as a step of its own.
    this.settleEdit();
    if (checkpoint) this.checkpoint();
    this.drawings = drawings;
    this.releaseSelection();
    this.callbacks.onDrawingsChange(this.drawings);
    this.invalidate();
  }

  /**
   * Ends a drawing's move or reshape, reporting the drawings when it moved them, or putting them
   * and the selection back when the press was `cancelled`.
   */
  private settleEdit(cancelled = false) {
    const drag = this.drag;
    if (drag?.kind !== "move" && drag?.kind !== "reshape") return;
    this.drag = null;
    if (!drag.moved) return;
    if (!cancelled) {
      this.callbacks.onDrawingsChange(this.drawings);
      return;
    }
    // A press the browser took (a phone's swipe turning into a scroll) puts the drawing back, and
    // the selection its first move made, which would otherwise keep the page from scrolling.
    const before = this.history.pop();
    if (before) this.drawings = before;
    this.selected = drag.selected;
    this.invalidate();
  }

  /** Moves a draft's waiting anchor, the one that follows the pointer, to `point`; whether it had one. */
  private moveWaitingAnchor(point: Point): boolean {
    if (!this.draft || this.placing === null) return false;
    this.draft.anchors[this.placing] = this.anchorAt(point);
    return true;
  }

  private cancelDraft() {
    if (!this.draft) return;
    this.draft = null;
    this.placing = null;
    this.invalidate();
  }

  /** The draft's anchor at `placing` is down: the next one follows the pointer, or it is done. */
  private placeNext(tool: DrawingTool) {
    const draft = this.draft;
    if (!draft || this.placing === null) return;
    const next = this.placing + 1;
    if (typeof tool.anchors !== "number" || next >= tool.anchors) {
      this.finishDraft(tool);
      return;
    }
    const placed = draft.anchors[next - 1];
    if (!placed) return;
    this.placing = next;
    draft.anchors[next] = { ...placed };
    this.invalidate();
  }

  private finishDraft(tool: DrawingTool) {
    const draft = this.draft;
    if (!draft) return;
    this.draft = null;
    this.placing = null;
    if (tool.anchors === "path") {
      // Simplify in pixels, where the tolerance means something, and keep the matching anchors.
      const points = draft.anchors.map((anchor) => ({
        ...this.pointOf(anchor, this.pricePane),
        anchor,
      }));
      draft.anchors = simplify(points, PATH_TOLERANCE, MAX_PATH_POINTS).map(
        (point) => point.anchor,
      );
    }
    // Drawings from another tab can fill the chart while this one is drawn; it is not kept then,
    // rather than dropping the oldest.
    if (drawingsFull(this.drawings)) this.invalidate();
    else this.commit([...this.drawings, draft]);
    // The new drawing is not selected: its toolbar comes up when the person clicks it.
    if (!tool.sticky) this.callbacks.onToolDone();
  }

  private moveDrawing(drag: Extract<Drag, { kind: "move" }>, point: Point) {
    const target = this.anchorAt(point, false);
    const startIndex = indexOfTime(this.bars, drag.origin.time, this.interval);
    const shift = Math.round(indexOfTime(this.bars, target.time, this.interval) - startIndex);
    const priceShift = target.price - drag.origin.price;
    const anchors = drag.anchors.map((anchor) => ({
      time: timeOfIndex(
        this.bars,
        indexOfTime(this.bars, anchor.time, this.interval) + shift,
        this.interval,
      ),
      price: anchor.price + priceShift,
    }));
    this.drawings = this.withDrawing(drag.id, (drawing) => ({ ...drawing, anchors }));
    this.invalidate();
  }

  /** Moves the anchor a reshape holds to `point`. */
  private reshapeDrawing(drag: Extract<Drag, { kind: "reshape" }>, point: Point) {
    const anchor = this.anchorAt(point);
    this.drawings = this.withDrawing(drag.id, (drawing) => ({
      ...drawing,
      anchors: drawing.anchors.with(drag.anchorIndex, anchor),
    }));
    this.invalidate();
  }

  /** The two fingers of a pinch: the x between them, and their distance apart. */
  private pinchSpan(): { mid: number; distance: number } | null {
    const [a, b] = [...this.touches.values()];
    if (!a || !b) return null;
    return { mid: (a.x + b.x) / 2, distance: Math.max(1, Math.abs(a.x - b.x)) };
  }

  /** Whether a press has moved past `DRAG_THRESHOLD` from where it started, which it then records. */
  private pressMoved(press: Press, point: Point) {
    if (!press.moved && distance(point, press.start) >= DRAG_THRESHOLD) {
      press.moved = true;
      // A drag under way shows its cursor (grabbing for a pan or a move).
      this.updateCursor();
    }
    return press.moved;
  }

  // Events.

  private listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ) {
    target.addEventListener(type, handler, options);
    this.cleanup.push(() => target.removeEventListener(type, handler, options));
  }

  private local(event: MouseEvent): Point {
    const rect = this.overlay.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private region(point: Point): "plot" | "price-axis" | "time-axis" {
    if (point.y > this.plotHeight) return "time-axis";
    if (point.x > this.plotWidth) return "price-axis";
    return "plot";
  }

  private onPointerDown(event: PointerEvent) {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    this.pointerType = event.pointerType;
    const point = this.local(event);
    this.overlay.setPointerCapture(event.pointerId);
    this.focus();
    this.stopMotion();
    // A touch's crosshair belongs to its last tap; a new press starts without it (a pan sets it).
    if (event.pointerType !== "mouse") this.pointer = null;

    if (event.pointerType === "touch") {
      this.touches.set(event.pointerId, point);
      // A third finger leaves the pinch to the first two.
      if (this.touches.size > 2) return;
      const span = this.touches.size === 2 ? this.pinchSpan() : null;
      if (span) {
        // The first finger's press gives way: a draft it was dragging out is dropped (one waiting
        // for its next anchor stays), and an edit is kept as it stands.
        if (this.drag?.kind === "draw") this.cancelDraft();
        this.settleEdit();
        // Neither finger is a pointer to follow while they pinch.
        this.pointer = null;
        this.drag = {
          kind: "pinch",
          distance: span.distance,
          spacing: this.spacing,
          index: this.indexAt(span.mid),
        };
        return;
      }
    }

    const region = this.region(point);
    if (region === "time-axis") {
      this.drag = {
        kind: "time-scale",
        start: point,
        moved: false,
        spacing: this.spacing,
      };
      return;
    }
    if (region === "price-axis") {
      const pane = this.paneAt(point.y);
      if (pane?.scale.current) {
        this.drag = {
          kind: "price-scale",
          start: point,
          moved: false,
          pane,
          range: { ...pane.scale.current },
        };
      }
      return;
    }

    const tool = this.registry.drawings.get(this.tool);
    // Drawings live on the prices; a press elsewhere pans.
    if (
      tool &&
      this.hasBars() &&
      !drawingsFull(this.drawings) &&
      this.contains(this.pricePane, point.y)
    ) {
      if (this.draft && this.placing !== null) {
        // The anchor following the pointer is placed where the press ends; a pinch it turns into
        // places nothing.
        this.drag = { kind: "place", start: point, moved: false };
        return;
      }
      const anchor = this.anchorAt(point, tool.anchors !== "path");
      // A drag from the first anchor places the second.
      const anchors =
        typeof tool.anchors === "number" && tool.anchors > 1 ? [anchor, { ...anchor }] : [anchor];
      this.draft = newDrawing(tool, anchors);
      this.drag = { kind: "draw", start: point, moved: false };
      this.invalidate();
      return;
    }

    const hit = this.hitDrawing(point);
    if (hit) {
      const { drawing, anchorIndex } = hit;
      // Selected once the press moves it, or on release as a tap: not by a pinch's first finger.
      const press = { start: point, moved: false, id: drawing.id, selected: this.selected };
      this.drag =
        anchorIndex === null
          ? {
              ...press,
              kind: "move",
              origin: this.anchorAt(point, false),
              anchors: drawing.anchors,
            }
          : { ...press, kind: "reshape", anchorIndex };
      return;
    }
    // A manual price scale moves with a drag that starts on the prices.
    const { scale: priceScale } = this.pricePane;
    const range =
      priceScale.auto || !this.contains(this.pricePane, point.y) ? null : priceScale.current;
    this.drag = {
      kind: "pan",
      start: point,
      moved: false,
      right: this.right,
      range: range && { ...range },
    };
    this.samples = [{ x: point.x, t: event.timeStamp }];
    this.pointer = point;
    this.updateCursor();
    this.invalidate(false);
  }

  private onPointerMove(event: PointerEvent) {
    this.pointerType = event.pointerType;
    const point = this.local(event);
    const drag = this.drag;

    if (event.pointerType === "touch" && this.touches.has(event.pointerId)) {
      this.touches.set(event.pointerId, point);
      const span = drag?.kind === "pinch" ? this.pinchSpan() : null;
      if (drag?.kind === "pinch" && span) {
        this.zoomAt(span.mid, drag.spacing * (span.distance / drag.distance), drag.index);
        return;
      }
    }

    if (!drag) {
      this.pointer = point;
      // The crosshair moves on the overlay; the base redraws only for a draft or a new hover.
      const base = this.moveWaitingAnchor(point) || this.rehover();
      this.updateCursor();
      this.invalidate(base);
      return;
    }

    switch (drag.kind) {
      case "pan": {
        if (!this.pressMoved(drag, point)) break;
        const pane = this.pricePane;
        const { scale } = pane;
        if (drag.range && !scale.auto) {
          const shift =
            ((point.y - drag.start.y) / pane.height) * (drag.range.max - drag.range.min);
          scale.current = {
            min: drag.range.min + shift,
            max: drag.range.max + shift,
          };
          scale.target = scale.current;
        }
        this.samples.push({ x: point.x, t: event.timeStamp });
        if (this.samples.length > FLING_SAMPLES) this.samples.shift();
        this.pointer = point;
        this.setView(drag.right - (point.x - drag.start.x) / this.spacing);
        break;
      }
      case "time-scale": {
        if (!this.pressMoved(drag, point)) break;
        const factor = Math.exp((point.x - drag.start.x) * TIME_AXIS_ZOOM);
        this.zoomAt(this.plotWidth, drag.spacing * factor);
        break;
      }
      case "price-scale": {
        // A press that does not move leaves the scale, and its auto fit, as they were.
        if (!this.pressMoved(drag, point)) break;
        drag.pane.scale.auto = false;
        const factor = Math.exp((point.y - drag.start.y) * PRICE_AXIS_ZOOM);
        const middle = (drag.range.max + drag.range.min) / 2;
        const half = ((drag.range.max - drag.range.min) / 2) * factor;
        drag.pane.scale.current = { min: middle - half, max: middle + half };
        drag.pane.scale.target = drag.pane.scale.current;
        this.invalidate();
        break;
      }
      case "draw": {
        const draft = this.draft;
        const tool = draft && this.toolOf(draft);
        if (!draft || !tool) break;
        // Recorded as it goes: a drag that ends back near its start is still a drag.
        this.pressMoved(drag, point);
        if (tool.anchors === "path") {
          const last = draft.anchors.at(-1);
          const lastPoint = last && this.pointOf(last, this.pricePane);
          const far = !lastPoint || distance(lastPoint, point) >= PATH_STEP;
          // Bounded while drawing; simplified to at most `MAX_PATH_POINTS` when the stroke ends.
          if (far && draft.anchors.length < MAX_PATH_POINTS * PATH_DRAFT_FACTOR) {
            draft.anchors.push(this.anchorAt(point, false));
          }
        } else {
          draft.anchors[tool.anchors > 1 ? 1 : 0] = this.anchorAt(point);
        }
        this.pointer = point;
        this.invalidate();
        break;
      }
      case "move":
      case "reshape": {
        const starting = !drag.moved;
        if (!this.pressMoved(drag, point)) break;
        // Undone as one step, taken once the press moves the drawing, which it selects.
        if (starting) {
          this.checkpoint();
          this.select(drag.id);
        }
        this.pointer = point;
        if (drag.kind === "move") this.moveDrawing(drag, point);
        else this.reshapeDrawing(drag, point);
        break;
      }
      case "place": {
        this.pressMoved(drag, point);
        this.moveWaitingAnchor(point);
        this.pointer = point;
        this.invalidate();
        break;
      }
      case "pinch":
        break;
    }
  }

  private onPointerUp(event: PointerEvent, cancelled = false) {
    this.touches.delete(event.pointerId);
    if (this.overlay.hasPointerCapture(event.pointerId)) {
      this.overlay.releasePointerCapture(event.pointerId);
    }
    const drag = this.drag;
    if (drag?.kind === "pinch") {
      // Lifting one finger of two ends the pinch without starting a pan.
      if (this.touches.size === 0) {
        this.drag = null;
        this.invalidate();
      }
      return;
    }
    // A tap on a drawing selects it; a press that moved it selected it as it started.
    if ((drag?.kind === "move" || drag?.kind === "reshape") && !drag.moved && !cancelled) {
      this.select(drag.id);
    }
    this.settleEdit(cancelled);
    this.drag = null;
    if (!drag) return;
    const point = this.local(event);

    switch (drag.kind) {
      case "pan": {
        if (!drag.moved) {
          // A tap on a touch screen places the crosshair there; a press the browser took is no tap.
          this.pointer = cancelled ? null : point;
          // A click on the empty plot deselects; a pan or a pinch keeps the selection in view.
          if (!cancelled) this.select(null);
        } else if (!cancelled && !this.reducedMotion) {
          const first = this.samples[0];
          const last = this.samples.at(-1);
          if (first && last && event.timeStamp - last.t < FLING_WINDOW_MS && last.t > first.t) {
            const velocity = (last.x - first.x) / (last.t - first.t);
            if (Math.abs(velocity) > FLING_MIN) this.velocity = velocity;
          }
        }
        break;
      }
      case "draw": {
        if (cancelled) {
          this.cancelDraft();
          break;
        }
        const tool = this.draft && this.toolOf(this.draft);
        if (!tool) break;
        if (typeof tool.anchors !== "number" || tool.anchors === 1) {
          this.finishDraft(tool);
          break;
        }
        // A click rather than a drag leaves the second anchor to follow the pointer.
        this.placing = 1;
        if (this.pressMoved(drag, point)) this.placeNext(tool);
        else this.invalidate();
        break;
      }
      case "place": {
        const tool = this.draft && this.toolOf(this.draft);
        if (cancelled || !tool || !this.moveWaitingAnchor(point)) break;
        this.placeNext(tool);
        break;
      }
      default:
        break;
    }
    // A finger lifted after a drag leaves no crosshair behind.
    if (event.pointerType !== "mouse" && drag.moved) this.pointer = null;
    this.updateCursor();
    this.invalidate();
  }

  private onPointerLeave(event: PointerEvent) {
    if (this.drag || event.pointerType !== "mouse") return;
    // Crossing between the plot and the axis layer stays on the chart.
    if (event.relatedTarget === this.overlay || event.relatedTarget === this.axisLayer) return;
    this.pointer = null;
    const base = this.hovered !== null;
    this.hovered = null;
    this.invalidate(base);
  }

  private onWheel(event: WheelEvent) {
    event.preventDefault();
    // A press holding the view keeps it; the next move would undo the wheel's change anyway.
    if (this.drag) return;
    const unit = event.deltaMode === 1 ? WHEEL_LINE : event.deltaMode === 2 ? this.height : 1;
    const dx = event.deltaX * unit;
    const dy = event.deltaY * unit;
    this.stopMotion();
    const point = this.local(event);
    if (event.ctrlKey || event.metaKey || Math.abs(dy) > Math.abs(dx)) {
      // A pinch on a trackpad arrives as a wheel with Ctrl, in finer steps.
      const factor = Math.exp(-dy * (event.ctrlKey ? PINCH_ZOOM : WHEEL_ZOOM));
      if (event.shiftKey) {
        this.panBy(-dy);
      } else {
        const x =
          this.isFollowing() && point.x > this.xOf(this.bars.length - 1)
            ? this.xOf(this.bars.length - 1)
            : point.x;
        this.zoomAt(Math.min(x, this.plotWidth), this.spacing * factor);
      }
    } else {
      this.panBy(-dx);
    }
  }

  private onDoubleClick(event: MouseEvent) {
    const region = this.region(this.local(event));
    if (region === "price-axis") this.resetPriceScale();
    else if (region === "time-axis") this.animateView(this.latestRight, DEFAULT_SPACING);
  }

  /** What a view key does, moving through time or zooming; null for any other key. */
  private viewKey(event: KeyboardEvent): (() => void) | null {
    const step = Math.max(1, Math.round(this.plotWidth / this.spacing / (event.shiftKey ? 2 : 10)));
    switch (event.key) {
      case "ArrowLeft":
        return () => this.animateView(this.right - step, this.spacing);
      case "ArrowRight":
        return () => this.animateView(this.right + step, this.spacing);
      case "+":
      case "=":
      case "ArrowUp":
        return () => this.zoom(ZOOM_STEP);
      case "-":
      case "_":
      case "ArrowDown":
        return () => this.zoom(1 / ZOOM_STEP);
      case "End":
        return () => this.scrollToLatest();
      case "Home":
        return () =>
          this.animateView(
            Math.min(this.bars.length - 1, this.rightFor(0, this.spacing / 2, this.spacing)),
            this.spacing,
          );
      default:
        return null;
    }
  }

  private onKey(event: KeyboardEvent) {
    const view = this.viewKey(event);
    if (view) {
      // Plain keys only, so Cmd or Ctrl with plus or minus stays the browser's page zoom. They
      // wait while a press holds the view, as the wheel does.
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (!this.drag) view();
      event.preventDefault();
      return;
    }
    if (isShortcut(event, UNDO_KEY)) {
      // Shift with it is redo elsewhere, which the chart does not have.
      if (event.shiftKey || this.history.length === 0) return;
      this.undo();
      event.preventDefault();
      return;
    }
    switch (event.key) {
      case "Escape":
        if (this.draft) this.cancelDraft();
        else if (this.selected) this.select(null);
        else if (this.tool !== CURSOR) this.callbacks.onToolDone();
        else return;
        break;
      case "Delete":
      case "Backspace":
        if (!this.selected) return;
        this.removeDrawing(this.selected);
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  /**
   * Where touch drags go, which the browser settles before a press reaches the chart. A vertical
   * swipe over the plot scrolls the page, unless the chart needs it: to draw, to move the selected
   * drawing, or to move prices scaled by hand. The axis layer covers the price axis.
   */
  private updateTouch() {
    const holds = this.tool !== CURSOR || this.selected !== null || !this.pricePane.scale.auto;
    restyle(this.overlay, "touchAction", holds ? "none" : "pan-y");
    restyle(this.axisLayer, "width", `${this.priceAxisWidth}px`);
    restyle(this.axisLayer, "height", `${this.plotHeight}px`);
  }

  private updateCursor() {
    const point = this.pointer;
    let cursor = "crosshair";
    const drag = this.drag;
    if (drag?.kind === "pan" && drag.moved) cursor = "grabbing";
    else if (drag?.kind === "move" || drag?.kind === "reshape") cursor = "grabbing";
    else if (point && this.region(point) === "price-axis") cursor = "ns-resize";
    else if (point && this.region(point) === "time-axis") cursor = "ew-resize";
    else if (this.tool === CURSOR && this.hovered) cursor = "move";
    restyle(this.overlay, "cursor", cursor);
    restyle(this.axisLayer, "cursor", cursor);
  }
}

/** Sets an inline style only when it differs, so a frame that changes nothing touches no style. */
function restyle(
  element: HTMLElement,
  property: "touchAction" | "cursor" | "width" | "height",
  value: string,
) {
  if (element.style[property] !== value) element.style[property] = value;
}

function clampSpacing(spacing: number) {
  return clamp(spacing, MIN_SPACING, MAX_SPACING);
}
