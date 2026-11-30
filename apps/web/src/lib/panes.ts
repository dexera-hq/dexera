/** The panes people resize: their names, limits and defaults in px, and how each is remembered. */
import { isOneOf } from "@dexera/api-client";
import { type PreferenceCookie, writePreference } from "./preference-cookie";
import { keysOf } from "./records";
import { clamp } from "./scale";

/** A divider's line, which takes its room beside the panes. */
export const DIVIDER = 1;

type Limits = { label: string; min: number; max: number; initial: number; collapsed: number };

/**
 * Panes that keep a width, each remembered in the cookie of its name. With its divider the sidebar
 * is 240px, or 68px as its rail of icons.
 */
export const PANES = {
  sidebar: {
    label: "Sidebar",
    min: 200,
    max: 360,
    initial: 240 - DIVIDER,
    collapsed: 68 - DIVIDER,
  },
  tools: { label: "Tools", min: 320, max: 720, initial: 416, collapsed: 28 },
} as const satisfies Partial<Record<PreferenceCookie, Limits>>;
export type PaneId = keyof typeof PANES;
export const PANE_IDS = keysOf(PANES);
export type PaneState = { width: number; collapsed: boolean };

const CHART_MIN = 320;
/** Panes that take whatever the others leave. A section has room for the terminal's own panes. */
export const FLEXIBLE_PANES = {
  section: { label: "Section", min: CHART_MIN + DIVIDER + PANES.tools.min },
  chart: { label: "Chart", min: CHART_MIN },
} as const satisfies Record<string, Pick<Limits, "label" | "min">>;
export type FlexiblePaneId = keyof typeof FLEXIBLE_PANES;

const STATES = ["expanded", "collapsed"] as const;
type State = (typeof STATES)[number];

/** The pane from its cookie's value, its state and its width; anything malformed is the default,
 *  and a width outside the limits is the nearest one inside. */
export function parsePane(id: PaneId, value: string | undefined): PaneState {
  const { min, max, initial } = PANES[id];
  const [, state, width] = /^([a-z]+)\.(\d{1,5})$/.exec(value ?? "") ?? [];
  if (!isOneOf(STATES, state)) return { width: initial, collapsed: false };
  return { width: clamp(Number(width), min, max), collapsed: state === "collapsed" };
}

export function serializePane({ width, collapsed }: PaneState): string {
  const state: State = collapsed ? "collapsed" : "expanded";
  return `${state}.${Math.round(width)}`;
}

/** Panes changed since this page loaded, which a section kept by the router does not know. */
const changed = new Map<PaneId, PaneState>();

export function rememberPane(id: PaneId, state: PaneState) {
  changed.set(id, state);
  writePreference(id, serializePane(state));
}

/** What a pane starts from: the state the server read, unless it changed on this page since. */
export const startingPane = (id: PaneId, served: PaneState): PaneState => changed.get(id) ?? served;
