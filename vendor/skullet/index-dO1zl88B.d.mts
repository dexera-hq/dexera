/** A box to draw, relative to the layer it was measured against. */
type SkeletonRect = {
    x: number;
    y: number;
    width: number;
    height: number;
    radius: string;
};
/** The font line each line of text is drawn from. */
type TextTop = "ascender" | "cap-height" | "x-height";
/** The font line each line of text is drawn down to. */
type TextBottom = "baseline" | "descender";
declare const DEFAULT_TEXT: {
    readonly top: "ascender";
    readonly bottom: "descender";
};
/** Measures what `root` holds into rects relative to `layer`; without `mark`, `root` is left untouched. */
declare function measureSkeleton(root: HTMLElement, layer: HTMLElement, { mark, onCovered, }?: {
    mark?: boolean;
    /** What's drawn as one block, its own paint to hide — for a caller that can't mark it. */
    onCovered?: (covered: Set<Element>) => void;
}): SkeletonRect[];

type SkulletColors = {
    /** The skeleton's fill. */
    base: string;
    /** The shimmer sweeping across it. */
    highlight: string;
};
/** `shimmer` sweeps the whole page, `group-shimmer` each skeleton, `pulse` fades; all hold still under reduced motion. */
type SkulletAnimation = "shimmer" | "group-shimmer" | "pulse" | "none";
/** How quickly the animation loops — each animation has its own slow and fast. */
type SkulletSpeed = "slow" | "fast";
/** How much of each line of text is drawn: from the font's `top` line down to its `bottom` line. */
type SkulletText = {
    top?: TextTop;
    bottom?: TextBottom;
};
/** `system` follows the page's `color-scheme` — set by a class or the OS alike; the others pin one set of colours. */
type SkulletMode = "light" | "dark" | "system";
type SkulletTheme = {
    light?: SkulletColors;
    dark?: SkulletColors;
    /** How round each line of text, and any other single bar, is drawn — any CSS length; `999px` for pills. Images and chips keep their own. */
    radius?: string;
    animation?: SkulletAnimation;
    speed?: SkulletSpeed;
    text?: SkulletText;
};
declare const DEFAULT_COLORS: {
    light: SkulletColors;
    dark: SkulletColors;
};
declare const DEFAULT_THEME: {
    readonly animation: "shimmer";
    readonly speed: "slow";
    readonly text: {
        readonly top: "ascender";
        readonly bottom: "descender";
    };
    readonly light: SkulletColors;
    readonly dark: SkulletColors;
};
/** A theme's custom properties for one set of colours, for a style attribute. */
declare function themeVariables(theme?: SkulletTheme, mode?: "light" | "dark" | null): Record<string, string>;
/** CSS for a theme on `selector`; colours follow `mode`, and are left out when neither is given. */
declare function skulletCSS({ theme, mode, text, selector, }: {
    theme?: SkulletTheme;
    mode?: SkulletMode;
    text?: SkulletText;
    selector?: string;
}): string;
/** Sets a theme for the whole page, for setups without a provider. */
declare function applyTheme(theme?: SkulletTheme, mode?: SkulletMode, { nonce }?: {
    nonce?: string;
}): void;
/** The same CSS as a whole element, for templates that can only render HTML strings. */
declare const themeStyleTag: (config: {
    theme?: SkulletTheme;
    mode?: SkulletMode;
    text?: SkulletText;
}, nonce?: string) => string;

/** On with `?skullet-debug`, `skullet:debug` = "1" in localStorage or `setDebug(true)`; for `element`, also inside `[skullet-debug]`. */
declare const debugging: (element?: Element | null) => boolean;
declare function setDebug(on: boolean): void;

/** Forgets remembered shapes — call it on sign-out. */
declare function forgetShapes({ persisted }?: {
    persisted?: boolean | undefined;
}): void;

type Length = string | number;
type SkeletonBoxOptions = {
    height?: Length;
    width?: Length;
    radius?: Length;
};
declare const DEFAULT_SKELETON_BOX_OPTIONS: {
    height: string;
    width: string;
    radius: string;
};
declare function skeletonBoxStyle({ height, width, radius, }?: SkeletonBoxOptions): {
    height: string;
    width: string;
    borderRadius: string;
};
/** A single bar, shimmering in step with every skeleton on the page once it is in the document. */
declare function createSkeletonBox(options?: SkeletonBoxOptions): HTMLSpanElement;

/** Where one piece of a reveal sits: a piece of content arriving, or a rect of the skeleton leaving. */
type Piece = {
    rect: DOMRect;
    /** Its row or card: the nearest ancestor with two or more siblings like it. Null for a rect outside any. */
    unit: DOMRect | null;
    /** Smaller text than the largest in its unit. */
    secondary: boolean;
    /** The whole reveal. */
    reveal: DOMRect;
    /** ms since the first of the reveals landing alongside this one. */
    late: number;
};
/** What a reveal knows as its content lands, for `choose`. */
type RevealContext = {
    content: HTMLElement;
    reveal: HTMLElement;
    /** ms the skeleton was up; Infinity when it was server-rendered or there was none. */
    waited: number;
    /** Someone scrolled or typed in the last 400ms. */
    input: boolean;
    /** The skeleton was drawn from the data on screen. */
    refetch: boolean;
    height: number;
    /** How many pieces the content arrives in. */
    pieces: number;
};
/** One pane under a wipe: `rect` is its own box, `reveal` the box the front crosses, both in viewport px. */
type WipePane = {
    rect: DOMRect;
    reveal: DOMRect;
};
/** A front crossing the whole reveal, as a mask drawn each frame. */
type Wipe = {
    /** The incoming pane's `mask-image` at `progress`, 0 to 1. */
    mask: (progress: number, pane: WipePane) => string;
    /** The outgoing pane's; the inverse of `mask` when left out. */
    out?: (progress: number, pane: WipePane) => string;
    /** Runs once on the incoming pane; `progress` keeps counting past 1. */
    effect?: (element: HTMLElement, front: WipePane & {
        progress: () => number;
    }) => void;
};
/** How content replaces its skeleton; what `choose` returns as content lands wins over the fields beside it. */
type RevealSpec = {
    order?: "together" | ((piece: Piece) => number | null);
    /** Where each piece starts from, on top of the fade: `{ filter: "blur(6px)" }`. */
    enter?: Keyframe;
    wipe?: Wipe;
    delay?: number;
    /** 0 is instant. */
    duration?: number;
    /** ms a skeleton waits before it shows, so data that beats it never shows one. */
    hold?: number;
    choose?: (context: RevealContext) => RevealSpec;
};
/** A built-in reveal by name, or one of your own. */
type RevealMode = "together" | "sequence" | "smart" | "sweep" | RevealSpec;
declare const SKELETON_DELAY = 150;
/** `sequence`: each piece timed by its place in the reveal, top to bottom, then a little left to right. */
declare const byPosition: ({ rect, reveal }: Piece) => number;
/** `smart`'s order: rows arrive whole, in page order, on screen only, main text first. */
declare const byRow: ({ rect, unit, secondary, late }: Piece) => number | null;
declare const instant: RevealSpec;
declare const together: RevealSpec;
declare const sequence: RevealSpec;
/** Picks for each reveal from how it loaded and what it holds, holding its skeleton back a moment. */
declare const smart: RevealSpec;

/** `smart`, wiping content in behind one band of the shimmer. */
declare const sweep: RevealSpec;

type RevealOptions = {
    /** Remembers the shape under this key; without it, one is derived from the markup. */
    id?: string;
    /** How content replaces its skeleton: `smart` (the default), `together`, `sequence`, `sweep`, or a `RevealSpec` of your own. */
    reveal?: RevealMode;
    /** Read to screen readers while loading, in place of the skeleton — "Loading profile". */
    label?: string;
    /** Called once content has come in over a skeleton. */
    onReveal?: () => void;
    /** Set to `false` to neither store this shape nor draw from a stored one. */
    remember?: boolean;
};
/** Shows a skeleton of content while it loads, then crossfades to the content itself. */
declare class Reveal {
    private element;
    private options;
    private current;
    private ghost;
    private memory;
    private arrival;
    constructor(element: HTMLElement, options?: RevealOptions);
    /** Shows a skeleton measured from `content`, rendered from sample data, or else the shape last shown. */
    load(content?: Node | string): HTMLElement;
    show(content: Node | string): HTMLElement;
    private swap;
    destroy(): void;
}

export { setDebug as A, skeletonBoxStyle as B, skulletCSS as C, DEFAULT_COLORS as D, smart as E, sweep as F, themeStyleTag as G, themeVariables as H, together as I, type Piece as P, type RevealMode as R, type SkeletonRect as S, type TextBottom as T, type Wipe as W, type SkulletAnimation as a, DEFAULT_SKELETON_BOX_OPTIONS as b, DEFAULT_TEXT as c, DEFAULT_THEME as d, Reveal as e, type RevealContext as f, type RevealOptions as g, type RevealSpec as h, SKELETON_DELAY as i, type SkeletonBoxOptions as j, type SkulletColors as k, type SkulletMode as l, type SkulletSpeed as m, type SkulletText as n, type SkulletTheme as o, type TextTop as p, type WipePane as q, applyTheme as r, byPosition as s, byRow as t, createSkeletonBox as u, debugging as v, forgetShapes as w, instant as x, measureSkeleton as y, sequence as z };
