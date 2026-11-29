import * as react_jsx_runtime from 'react/jsx-runtime';
import React from 'react';

/** The font line each line of text is drawn from. */
type TextTop = "ascender" | "cap-height" | "x-height";
/** The font line each line of text is drawn down to. */
type TextBottom = "baseline" | "descender";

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

type Length = string | number;
type SkeletonBoxOptions = {
    height?: Length;
    width?: Length;
    radius?: Length;
};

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

type SkeletonBoxProps = SkeletonBoxOptions & {
    className?: string;
    style?: React.CSSProperties;
};
declare const SkeletonBox: ({ height, width, radius, className, style, }: SkeletonBoxProps) => react_jsx_runtime.JSX.Element;
type SharedProps = {
    /** Shows the skeleton, even over `data`. With `data`, it also shows while there is none. */
    loading?: boolean;
    /** Remembers the shape under this key across visits. */
    id?: string;
    /** Set to `false` to neither store this shape nor draw from a stored one. */
    remember?: boolean;
    /** Read to screen readers while loading, in place of the skeleton — "Loading profile". */
    label?: string;
    /** Shown while loading instead of the measured skeleton. */
    skeleton?: React.ReactNode;
    empty?: boolean;
    emptyMessage?: React.ReactNode;
    error?: React.ReactNode;
    /** Called once content has come in over a skeleton. */
    onReveal?: () => void;
    className?: string;
    style?: React.CSSProperties;
};
type ChildrenProps = SharedProps & {
    children: React.ReactNode;
    data?: never;
    sample?: never;
};
type RenderProps<T> = SharedProps & {
    /** Loading while `null` or `undefined`, unless `loading` says otherwise. */
    data: T | null | undefined;
    /** Stands in for `data` to draw the skeleton before any has loaded. */
    sample?: T;
    children: (data: T) => React.ReactNode;
};
type SkeletonProps<T = unknown> = ChildrenProps | RenderProps<T>;
declare function Skeleton<T>(props: SkeletonProps<T>): react_jsx_runtime.JSX.Element;

type SkeletonSuspenseProps = {
    children: React.ReactNode;
    /** The content rendered from sample data, measured into the fallback; without it, the shape last shown. */
    skeleton?: React.ReactNode;
    /** Remembers the shape under this key across visits. */
    id?: string;
    /** Set to `false` to neither store this shape nor draw from a stored one. */
    remember?: boolean;
    /** Read to screen readers while suspended, in place of the skeleton. */
    label?: string;
    /** Called once content has come in over the skeleton. */
    onReveal?: () => void;
    className?: string;
    style?: React.CSSProperties;
};
/** A Suspense boundary whose fallback is a measured skeleton, crossfading into the content. */
declare function SkeletonSuspense({ children, skeleton, id, remember: own, label, onReveal, className, style, }: SkeletonSuspenseProps): react_jsx_runtime.JSX.Element;

type SkulletConfig = {
    /** Set on the inline script and stylesheets skullet renders, for a Content Security Policy. */
    nonce?: string;
    /** Colours for light and dark; `mode` picks between them. */
    theme?: SkulletTheme;
    mode?: SkulletMode;
    /** Where text bars run: from `top` (ascender, cap-height, x-height) down to `bottom` (baseline, descender). */
    text?: SkulletText;
    /** How content replaces its skeleton: `smart` (the default), `together`, `sequence`, `sweep`, or a `RevealSpec` of your own. */
    reveal?: RevealMode;
    /** Outlines every reveal with where its skeleton came from and whether anything moved. */
    debug?: boolean;
    /** Set to `false` to store no shapes and draw from none, for everything inside. */
    remember?: boolean;
};
declare const useSkullet: () => SkulletConfig;
/** The reveal a component inside should use. */
declare const useReveal: () => RevealMode | undefined;
/** Settings for every skullet component inside — per request on the server, as a nonce must be. */
declare function SkulletProvider({ children, ...config }: SkulletConfig & {
    children: React.ReactNode;
}): react_jsx_runtime.JSX.Element;

export { Skeleton, SkeletonBox, type SkeletonBoxProps, type SkeletonProps, SkeletonSuspense, type SkeletonSuspenseProps, type SkulletConfig, SkulletProvider, useReveal, useSkullet };
