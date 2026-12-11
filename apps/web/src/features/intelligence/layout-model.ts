/** The overview's layout: which modules show, in what order and at what size. A plain JSON
 *  document, versioned and checked on every read, so the same shape can later be kept per account
 *  by the API (see ADR 0027) instead of in the browser. */
import { isOneOf } from "@dexera/api-client";

/** A module per source. Each has a card on the overview and a full view of its own. */
export const MODULE_IDS = [
  "news",
  "outlook",
  "positioning",
  "funding",
  "seasonality",
  "calendar",
] as const;
export type ModuleId = (typeof MODULE_IDS)[number];

export const isModuleId = (value: unknown): value is ModuleId => isOneOf(MODULE_IDS, value);

/** The sizes a card snaps to, as columns by rows of the grid. */
export const MODULE_SIZES = ["small", "wide", "tall", "large"] as const;
export type ModuleSize = (typeof MODULE_SIZES)[number];

export const SIZE_LABELS = {
  small: "Small",
  wide: "Wide",
  tall: "Tall",
  large: "Large",
} satisfies Record<ModuleSize, string>;

/** A card spans one or two cells each way. */
export type Span = { columns: 1 | 2; rows: 1 | 2 };
export type Axis = keyof Span;

export const SIZE_SPAN = {
  small: { columns: 1, rows: 1 },
  wide: { columns: 2, rows: 1 },
  tall: { columns: 1, rows: 2 },
  large: { columns: 2, rows: 2 },
} as const satisfies Record<ModuleSize, Span>;

/** The most cells a card spans either way. */
export const MOST_SPAN = 2;

/** The size with these spans, a span past two cells taken as two. */
export function sizeOf(columns: number, rows: number): ModuleSize {
  const wide = columns >= 2;
  const tall = rows >= 2;
  return wide ? (tall ? "large" : "wide") : tall ? "tall" : "small";
}

/** `size` with some of its spans changed. */
export const resized = (size: ModuleSize, change: Partial<Span>) => {
  const span = { ...SIZE_SPAN[size], ...change };
  return sizeOf(span.columns, span.rows);
};

/** `size` the other way along `axis`: wider or narrower, taller or shorter. */
export const toggled = (size: ModuleSize, axis: Axis) =>
  resized(size, { [axis]: SIZE_SPAN[size][axis] === 2 ? 1 : 2 });

/** Two columns across. */
export const isWide = (size: ModuleSize) => SIZE_SPAN[size].columns === 2;

/** Two rows high, with room for a chart. */
export const isTall = (size: ModuleSize) => SIZE_SPAN[size].rows === 2;

export type ModuleSlot = { id: ModuleId; size: ModuleSize; hidden: boolean };

export const LAYOUT_VERSION = 1;

export type IntelligenceLayout = {
  version: typeof LAYOUT_VERSION;
  /** Every module exactly once, in the overview's order; a hidden one keeps its place. */
  modules: readonly ModuleSlot[];
};

/** The news and the outlook lead, the context sources follow. */
export const DEFAULT_LAYOUT: IntelligenceLayout = {
  version: LAYOUT_VERSION,
  modules: [
    { id: "news", size: "large", hidden: false },
    { id: "outlook", size: "wide", hidden: false },
    { id: "positioning", size: "small", hidden: false },
    { id: "funding", size: "small", hidden: false },
    { id: "calendar", size: "wide", hidden: false },
    { id: "seasonality", size: "wide", hidden: false },
  ],
};

/** The modules shown, in order. */
export const shownModules = (layout: IntelligenceLayout) =>
  layout.modules.filter((slot) => !slot.hidden);

/** The hidden modules, in the order they would come back. */
export const hiddenModules = (layout: IntelligenceLayout) =>
  layout.modules.filter((slot) => slot.hidden).map((slot) => slot.id);

const DEFAULT_SIZE = new Map(DEFAULT_LAYOUT.modules.map((slot) => [slot.id, slot.size]));

export type LayoutAction =
  /** Puts `id` where `over` is, shifting the modules between. */
  | { type: "move"; id: ModuleId; over: ModuleId }
  /** One place earlier or later among the modules shown. */
  | { type: "step"; id: ModuleId; by: -1 | 1 }
  | { type: "resize"; id: ModuleId; size: ModuleSize }
  | { type: "hide"; id: ModuleId }
  /** Shows a hidden module again, last, beside the card it was added from. */
  | { type: "add"; id: ModuleId }
  | { type: "reset" };

/** `items` with the one at `from` taken out and put back at `to`. */
export const moved = <T>(items: readonly T[], from: number, to: number): T[] => {
  const next = [...items];
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
};

const withModules = (layout: IntelligenceLayout, modules: ModuleSlot[]): IntelligenceLayout => ({
  ...layout,
  modules,
});

const update = (layout: IntelligenceLayout, id: ModuleId, patch: Partial<ModuleSlot>) =>
  withModules(
    layout,
    layout.modules.map((slot) => (slot.id === id ? { ...slot, ...patch } : slot)),
  );

/** The layout after `action`. An action that changes nothing answers the same layout. */
export function layoutReducer(
  layout: IntelligenceLayout,
  action: LayoutAction,
): IntelligenceLayout {
  const index = (id: ModuleId) => layout.modules.findIndex((slot) => slot.id === id);
  switch (action.type) {
    case "move": {
      const from = index(action.id);
      const to = index(action.over);
      if (from < 0 || to < 0 || from === to) return layout;
      return withModules(layout, moved(layout.modules, from, to));
    }
    case "step": {
      // Hidden modules are skipped: a step passes the next module shown.
      const shown = shownModules(layout);
      const at = shown.findIndex((slot) => slot.id === action.id);
      const over = shown[at + action.by];
      if (at < 0 || !over) return layout;
      return layoutReducer(layout, { type: "move", id: action.id, over: over.id });
    }
    case "resize": {
      const slot = layout.modules[index(action.id)];
      return !slot || slot.size === action.size
        ? layout
        : update(layout, action.id, { size: action.size });
    }
    case "hide": {
      const slot = layout.modules[index(action.id)];
      return !slot || slot.hidden ? layout : update(layout, action.id, { hidden: true });
    }
    case "add": {
      const at = index(action.id);
      const slot = layout.modules[at];
      if (!slot?.hidden) return layout;
      return withModules(layout, [
        ...layout.modules.filter((each) => each.id !== action.id),
        { ...slot, hidden: false },
      ]);
    }
    case "reset":
      return DEFAULT_LAYOUT;
  }
}

/** Whether the layout is the default one, so Reset has nothing to do. */
export const isDefaultLayout = (layout: IntelligenceLayout) =>
  serializeLayout(layout) === serializeLayout(DEFAULT_LAYOUT);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A slot as stored, if it reads as one. */
function slotOf(value: unknown): ModuleSlot | null {
  if (!isRecord(value) || !isModuleId(value.id)) return null;
  return {
    id: value.id,
    size: isOneOf(MODULE_SIZES, value.size) ? value.size : (DEFAULT_SIZE.get(value.id) ?? "small"),
    hidden: value.hidden === true,
  };
}

/** Turns an older stored version into the current one. Each entry takes its version's document to
 *  the next; a version without one cannot be read and the layout starts over. */
export type LayoutMigrations = Readonly<
  Record<number, (document: Record<string, unknown>) => Record<string, unknown>>
>;

/** None yet: version 1 is the first. */
const MIGRATIONS: LayoutMigrations = {};

/** The current layout from a stored document: unknown and repeated modules are dropped, a missing
 *  module joins at the end at its default size, a bad size takes its default. Null when the
 *  document is not a layout of a version this page can read. */
export function layoutOf(
  value: unknown,
  migrations: LayoutMigrations = MIGRATIONS,
): IntelligenceLayout | null {
  if (!isRecord(value)) return null;
  const { version } = value;
  // A later version, written by a newer page, is not guessed at.
  if (typeof version !== "number" || !Number.isInteger(version) || version > LAYOUT_VERSION)
    return null;
  let document = value;
  for (let from = version; from < LAYOUT_VERSION; from += 1) {
    const migrate = migrations[from];
    if (!migrate) return null;
    document = migrate(document);
  }
  if (!Array.isArray(document.modules)) return null;
  const seen = new Set<ModuleId>();
  const modules: ModuleSlot[] = [];
  for (const entry of document.modules) {
    const slot = slotOf(entry);
    if (!slot || seen.has(slot.id)) continue;
    seen.add(slot.id);
    modules.push(slot);
  }
  if (modules.length === 0) return null;
  for (const slot of DEFAULT_LAYOUT.modules) if (!seen.has(slot.id)) modules.push(slot);
  return { version: LAYOUT_VERSION, modules };
}

/** The layout from what was stored: the default when nothing was, or it cannot be read. */
export function parseLayout(stored: string | null | undefined): IntelligenceLayout {
  if (!stored) return DEFAULT_LAYOUT;
  try {
    return layoutOf(JSON.parse(stored)) ?? DEFAULT_LAYOUT;
  } catch {
    return DEFAULT_LAYOUT;
  }
}

/** The stored form; `parseLayout` reads it back. */
export const serializeLayout = (layout: IntelligenceLayout) =>
  JSON.stringify({
    version: layout.version,
    modules: layout.modules.map(({ id, size, hidden }) => ({ id, size, hidden })),
  });
