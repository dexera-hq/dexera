// Ported from Rare UI (https://rareui.com), github.com/swamimalode07/rare-ui.
// Copyright (c) 2026 Swami Malode. MIT + Commons Clause License Condition v1.0 + Attribution.
"use client";

import {
  AnimatePresence,
  type AnimationPlaybackControls,
  animate,
  motion,
  type Transition,
  useMotionValue,
  useReducedMotion,
  type Variants,
} from "motion/react";
import {
  type ComponentProps,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import styles from "./web-search.module.css";

export type WebSearchStatus = "searching" | "done";

/**
 * Dexera: a source names its site rather than deriving it from a URL, may have no address (market
 * data read through Dexera), and shows an icon instead of a favicon fetched from the site.
 */
export type WebSource = {
  id: string;
  title: string;
  /** Who published it, such as "Hyperliquid". */
  site: string;
  /** Where to read it; without one the card is not a link. Only http(s) addresses. */
  url?: string;
  snippet?: string;
  icon?: ReactNode;
};

const COLUMNS = 4;
// Each result closes this share of the gap left, so the ring fills fast early and never ends alone.
const STEP = 0.3;
const START = 0.08;
const CREEP = 0.25;
const CREEP_SECONDS = 4;
const RING_HOLD = 0.45;
const STACK = 4;
// Hover waits a beat before acting, so a pointer just passing through never triggers it.
const SPREAD_DELAY = 150;
const PREVIEW_DELAY = 300;
const LEAVE_DELAY = 150;
/** Room kept between a citation's preview and the window's edge. */
const EDGE = 8;
const PREVIEW_WIDTH = 288;

const SWAP: Transition = { type: "spring", duration: 0.55, bounce: 0.1 };
const POP: Transition = { type: "spring", duration: 0.5, bounce: 0.4 };
const SPREAD: Transition = { type: "spring", duration: 0.35, bounce: 0 };
const OPEN: Transition = { type: "spring", duration: 0.5, bounce: 0.08 };
const CARD: Transition = { type: "spring", duration: 0.5, bounce: 0.1 };
const STAGGER = 0.045;
const RING: Transition = { type: "spring", duration: 0.6, bounce: 0 };
const INSTANT: Transition = { duration: 0 };

const swapVariants: Variants = {
  enter: { y: 6, opacity: 0, filter: "blur(3px)" },
  center: { y: 0, opacity: 1, filter: "blur(0px)" },
  exit: { y: -6, opacity: 0, filter: "blur(3px)" },
};

const cardVariants: Variants = {
  enter: { opacity: 0, y: 8, scale: 0.97, filter: "blur(6px)" },
  center: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
  exit: { opacity: 0, scale: 0.97, filter: "blur(4px)" },
};

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const RING_CIRCLE = { ...STROKE, cx: 14, cy: 14, r: 13, strokeWidth: 1.5 };

/** Dexera: only http(s) addresses become links; anything else in a source is shown, not followed. */
const safeUrl = (url: string | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined);

const noSubscription = () => () => {};

const linkTo = (url: string | undefined) =>
  url ? { href: url, target: "_blank", rel: "noopener noreferrer" } : {};

export type WebSearchProps = Omit<ComponentProps<"div">, "children"> & {
  sources: readonly WebSource[];
  status?: WebSearchStatus;
  query?: string;
  label?: string;
  /** How far the search is, from 0 to 1; without it the ring fills with each source. */
  progress?: number;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function WebSearch({
  sources,
  status = "done",
  query,
  label,
  progress,
  open,
  defaultOpen = true,
  onOpenChange,
  className,
  ...props
}: WebSearchProps) {
  const reduced = !!useReducedMotion();
  const panelId = useId();
  const [openState, setOpenState] = useState(defaultOpen);
  const [expanded, setExpanded] = useState(false);
  const [measureRef, labelWidth] = useSize<HTMLSpanElement>("width");

  const searching = status === "searching";
  const isOpen = open ?? openState;
  const count = sources.length;
  const ring = Math.min(
    1,
    Math.max(0, progress ?? (count === 0 ? START : 1 - (1 - STEP) ** count)),
  );
  const text =
    label ??
    (searching
      ? query
        ? `Searching “${query}”`
        : "Searching the web"
      : `Searched ${count} ${count === 1 ? "site" : "sites"}`);

  // The last slot belongs to the more card from the fourth result on.
  const overflow = !expanded && count >= COLUMNS;
  const shown = overflow ? sources.slice(0, COLUMNS - 1) : sources;
  const hidden = overflow ? sources.slice(COLUMNS - 1) : [];
  // Empty slots keep the first row full while results are still landing.
  const skeletons = searching && !overflow ? Math.max(0, COLUMNS - count) : 0;

  const toggle = () => {
    const next = !isOpen;
    if (open === undefined) setOpenState(next);
    onOpenChange?.(next);
  };

  const swap = reduced ? INSTANT : SWAP;
  // After expanding, the stagger starts at the first card that was hidden.
  const stagger = (i: number): Transition =>
    reduced ? INSTANT : { ...CARD, delay: Math.max(0, i - (expanded ? COLUMNS - 1 : 0)) * STAGGER };

  const cell = (key: string, i: number, child: ReactNode) => (
    <motion.li
      key={key}
      className={styles.cell}
      layout={!reduced}
      variants={cardVariants}
      initial="enter"
      animate="center"
      exit="exit"
      transition={stagger(i)}
    >
      {child}
    </motion.li>
  );

  const showPanel = isOpen && (count > 0 || searching);

  return (
    <div
      data-slot="web-search"
      data-status={status}
      data-open={isOpen || undefined}
      className={`${styles.root} ${className ?? ""}`}
      {...props}
    >
      <button
        type="button"
        data-slot="web-search-trigger"
        onClick={toggle}
        aria-expanded={isOpen}
        aria-controls={showPanel ? panelId : undefined}
        className={styles.trigger}
      >
        <GlobeTile searching={searching} progress={ring} reduced={reduced} />

        {/* The label springs between widths, so the icons beside it glide instead of jumping. */}
        <motion.span
          className={styles.labelSlot}
          initial={false}
          animate={{ width: labelWidth ?? "auto" }}
          transition={swap}
        >
          <span ref={measureRef} aria-hidden="true" className={styles.measure}>
            {text}
          </span>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={text}
              variants={swapVariants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={swap}
              className={styles.label}
            >
              {searching ? <Shimmer reduced={reduced}>{text}</Shimmer> : text}
            </motion.span>
          </AnimatePresence>
        </motion.span>

        <FaviconStack sources={sources} reduced={reduced} />

        <motion.span
          className={styles.chevron}
          initial={false}
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={reduced ? INSTANT : OPEN}
        >
          <Chevron />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {showPanel && (
          <Collapse key="sources" reduced={reduced}>
            <ol id={panelId} data-slot="web-search-sources" className={styles.grid}>
              <AnimatePresence mode="popLayout">
                {shown.map((source, i) =>
                  cell(source.id, i, <SourceCard source={source} index={i + 1} />),
                )}
                {Array.from({ length: skeletons }, (_, i) => (
                  <motion.li
                    key={`skeleton-${count + i}`}
                    aria-hidden="true"
                    layout={!reduced}
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0, transition: { duration: 0.15 } }}
                    transition={stagger(count + i)}
                  >
                    <SkeletonCard reduced={reduced} delay={i * 0.12} />
                  </motion.li>
                ))}
                {hidden.length > 0 &&
                  cell(
                    "more",
                    COLUMNS - 1,
                    <MoreCard
                      sources={hidden}
                      onClick={() => setExpanded(true)}
                      reduced={reduced}
                    />,
                  )}
                {expanded &&
                  count >= COLUMNS &&
                  cell(
                    "less",
                    count,
                    <button
                      type="button"
                      onClick={() => setExpanded(false)}
                      className={`${styles.card} ${styles.less}`}
                    >
                      <Chevron className={styles.lessChevron} />
                      Show less
                    </button>,
                  )}
              </AnimatePresence>
            </ol>
          </Collapse>
        )}
      </AnimatePresence>
    </div>
  );
}

function Chevron({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width={14}
      height={14}
      {...STROKE}
      strokeWidth={2.6}
      className={`${styles.chevronGlyph} ${className ?? ""}`}
    >
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function Collapse({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  const [ref, height] = useSize<HTMLDivElement>("height");
  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      // Height auto only animates on mount, so the measured height carries every later change.
      animate={{ height: height ?? "auto", opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={reduced ? INSTANT : { height: OPEN, opacity: { duration: 0.25 } }}
      className={styles.collapse}
    >
      {/* The inset gives the hover lift and focus rings room before the clip. */}
      <div ref={ref} className={styles.collapseInner}>
        {children}
      </div>
    </motion.div>
  );
}

function SourceCard({ source, index }: { source: WebSource; index: number }) {
  const url = safeUrl(source.url);
  const content = (
    <>
      <span className={styles.cardTitle}>{source.title}</span>
      <span className={styles.cardFoot}>
        <Favicon source={source} size={16} />
        <span className={styles.cardSite}>{source.site}</span>
        <span className={styles.cardIndex}>{index}</span>
      </span>
    </>
  );
  // Dexera: a source without an address is a plain card, not an anchor that goes nowhere.
  return url ? (
    <a
      data-slot="web-search-source"
      {...linkTo(url)}
      title={source.title}
      className={`${styles.card} ${styles.source}`}
    >
      {content}
    </a>
  ) : (
    <div
      data-slot="web-search-source"
      title={source.title}
      className={`${styles.card} ${styles.source}`}
      data-static=""
    >
      {content}
    </div>
  );
}

function MoreCard({
  sources,
  onClick,
  reduced,
}: {
  sources: readonly WebSource[];
  onClick: () => void;
  reduced: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Show ${sources.length} more sources`}
      className={`${styles.card} ${styles.source}`}
    >
      <FaviconStack sources={sources} reduced={reduced} />
      <span className={styles.more}>
        <span className={styles.moreCount}>
          <AnimatePresence initial={false} mode="popLayout">
            <motion.span
              key={sources.length}
              initial={{ y: "100%", opacity: 0, filter: "blur(2px)" }}
              animate={{ y: 0, opacity: 1, filter: "blur(0px)" }}
              exit={{ y: "-100%", opacity: 0, filter: "blur(2px)" }}
              transition={reduced ? INSTANT : SWAP}
            >
              {sources.length}
            </motion.span>
          </AnimatePresence>
        </span>
        more {sources.length === 1 ? "source" : "sources"}
      </span>
    </button>
  );
}

function SkeletonCard({ reduced, delay }: { reduced: boolean; delay: number }) {
  return (
    <div className={styles.skeleton}>
      <span className={styles.skeletonLines}>
        <span className={styles.bar} style={{ height: 10, width: "88%" }} />
        <span className={styles.bar} style={{ height: 10, width: "60%" }} />
      </span>
      <span className={styles.skeletonFoot}>
        <span className={styles.bar} style={{ height: 14, width: 14 }} />
        <span className={styles.bar} style={{ height: 8, width: 48 }} />
      </span>
      {!reduced && (
        <motion.span
          className={styles.sweep}
          initial={{ x: "-100%" }}
          animate={{ x: "100%" }}
          transition={{
            duration: 1.3,
            ease: "easeInOut",
            repeat: Number.POSITIVE_INFINITY,
            delay,
          }}
        />
      )}
    </div>
  );
}

function useSize<T extends HTMLElement>(side: "width" | "height") {
  const ref = useRef<T>(null);
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    // offsetWidth rounds down, which is enough to tip the label into an ellipsis.
    const observer = new ResizeObserver(() =>
      setSize(Math.ceil(node.getBoundingClientRect()[side])),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [side]);
  return [ref, size] as const;
}

function useHoverIntent(enterDelay: number) {
  const [active, setActive] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // Stable, because effects that open the preview depend on it.
  const set = useCallback((next: boolean, delay: number) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setActive(next), delay);
  }, []);
  // Touch has no hover, so a tap never leaves anything stuck open.
  const hover = useMemo(
    () => ({
      onPointerEnter: (event: ReactPointerEvent) =>
        event.pointerType === "mouse" && set(true, enterDelay),
      onPointerLeave: (event: ReactPointerEvent) =>
        event.pointerType === "mouse" && set(false, LEAVE_DELAY),
    }),
    [set, enterDelay],
  );
  return { active, set, hover };
}

function FaviconStack({
  sources,
  reduced,
  size = 20,
}: {
  sources: readonly WebSource[];
  reduced: boolean;
  size?: number;
}) {
  // Only the icons themselves spread on hover, not the pill or card around them.
  const { active: spread, hover } = useHoverIntent(SPREAD_DELAY);
  const shown = sources.slice(0, STACK);
  // The 2px plate around each icon counts in the layout, so the overlap makes room for it.
  const overlap = Math.round(size * 0.3) + 4;
  const shift = spread ? overlap - 2 : 0;
  return (
    <motion.span
      data-slot="web-search-stack"
      {...hover}
      className={styles.stack}
      initial={false}
      animate={{ paddingRight: shift * Math.max(0, shown.length - 1) }}
      transition={reduced ? INSTANT : SPREAD}
    >
      <AnimatePresence initial={false}>
        {shown.map((source, i) => (
          <motion.span
            key={source.id}
            // The separator is a plate in the surface color, so the icon's edge blends into it.
            className={styles.plate}
            style={{ zIndex: STACK - i, marginLeft: i === 0 ? 0 : -overlap }}
            initial={{ scale: 0, opacity: 0, x: shift * i }}
            animate={{ scale: 1, opacity: 1, x: shift * i }}
            exit={{ scale: 0, opacity: 0 }}
            transition={reduced ? INSTANT : { default: POP, x: SPREAD }}
          >
            <Favicon source={source} size={size} />
          </motion.span>
        ))}
      </AnimatePresence>
    </motion.span>
  );
}

/** Dexera: the source's icon, or its site's initial, on a neutral disc; no fetched favicons. */
function Favicon({ source, size }: { source: WebSource; size: number }) {
  return (
    <span
      aria-hidden="true"
      className={styles.favicon}
      style={{ width: size, height: size, fontSize: size * 0.5 }}
    >
      {source.icon ?? source.site.charAt(0)}
    </span>
  );
}

function GlobeTile({
  searching,
  progress,
  reduced,
}: {
  searching: boolean;
  progress: number;
  reduced: boolean;
}) {
  const fill = useMotionValue(searching ? 0 : 1);
  useEffect(() => {
    const target = searching ? progress : 1;
    if (reduced) {
      fill.jump(target);
      return;
    }
    let creep: AnimationPlaybackControls | undefined;
    const settle = animate(fill, target, RING);
    // Between results the ring keeps edging toward the next step, so it never looks stuck.
    if (searching) {
      void settle.then(() => {
        creep = animate(fill, target + (1 - target) * CREEP, {
          duration: CREEP_SECONDS,
          ease: "easeOut",
        });
      });
    }
    return () => {
      settle.stop();
      creep?.stop();
    };
  }, [searching, progress, reduced, fill]);

  return (
    <span className={styles.globe}>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width={15}
        height={15}
        {...STROKE}
        strokeWidth={2}
      >
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
      </svg>
      <motion.svg
        aria-hidden="true"
        viewBox="0 0 28 28"
        className={styles.ring}
        initial={false}
        animate={{ opacity: searching ? 1 : 0 }}
        // A finished search holds the full ring for a beat before it fades.
        transition={reduced ? INSTANT : { duration: 0.3, delay: searching ? 0 : RING_HOLD }}
      >
        <circle {...RING_CIRCLE} className={styles.ringTrack} />
        <motion.circle {...RING_CIRCLE} style={{ pathLength: fill }} />
      </motion.svg>
    </span>
  );
}

function Shimmer({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  if (reduced) return <span className={styles.muted}>{children}</span>;
  return (
    <motion.span
      className={styles.shimmer}
      initial={{ backgroundPosition: "100% 0" }}
      animate={{ backgroundPosition: "0% 0" }}
      transition={{ duration: 1.6, ease: "linear", repeat: Number.POSITIVE_INFINITY }}
    >
      {children}
    </motion.span>
  );
}

export type WebSearchCitationProps = Omit<ComponentProps<"span">, "children"> & {
  source: WebSource;
  index?: number;
  /** Dexera: the chip's accessible name; defaults to the title and site. */
  label?: string;
};

/**
 * A source cited inline. Hovering (after a beat), keyboard focus or a tap opens a preview of it.
 * Dexera: the preview is portaled and kept inside the window, so a scrolling log never clips it
 * and a phone never scrolls sideways; a tap on a linked chip previews first and follows the link
 * on a second tap; Escape closes it.
 */
export function WebSearchCitation({
  source,
  index,
  label,
  className,
  ...props
}: WebSearchCitationProps) {
  const reduced = !!useReducedMotion();
  const previewId = useId();
  const { active: open, set, hover } = useHoverIntent(PREVIEW_DELAY);
  const chip = useRef<HTMLElement>(null);
  const [place, setPlace] = useState<{ left: number; bottom: number } | null>(null);
  const url = safeUrl(source.url);
  const name = label ?? `${source.title}, ${source.site}`;

  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const rect = chip.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(PREVIEW_WIDTH, window.innerWidth - EDGE * 2);
      const center = rect.left + rect.width / 2;
      const left = Math.min(Math.max(EDGE, center - width / 2), window.innerWidth - EDGE - width);
      const bottom = window.innerHeight - rect.top;
      setPlace((was) => (was?.left === left && was.bottom === bottom ? was : { left, bottom }));
    };
    measure();
    // A scroll moves the chip away from where the preview was placed.
    const close = () => set(false, 0);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", measure);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", measure);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, set]);

  // A touch has no hover: the first tap previews, and on a link the next one follows it.
  const tapped = useRef(false);
  const onTouch = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") return;
    if (!open) {
      tapped.current = true;
      set(true, 0);
    }
  };
  const mounted = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );

  const common = {
    ref: chip as never,
    "aria-label": name,
    "aria-describedby": open ? previewId : undefined,
    onPointerDown: onTouch,
    className: styles.chip,
    "data-open": open || undefined,
  };

  const content = (
    <>
      <Favicon source={source} size={14} />
      {source.site}
      {index !== undefined && <span className={styles.chipIndex}>{index}</span>}
    </>
  );

  return (
    <span
      data-slot="web-search-citation"
      className={`${styles.citation} ${className ?? ""}`}
      {...hover}
      // Only keyboard focus opens it; a mouse click is already on its way to the link.
      onFocus={(event) => event.target.matches(":focus-visible") && set(true, 0)}
      onBlur={() => set(false, 0)}
      {...props}
    >
      {url ? (
        <a
          {...common}
          {...linkTo(url)}
          onClick={(event) => {
            if (tapped.current) {
              event.preventDefault();
              tapped.current = false;
            }
          }}
        >
          {content}
        </a>
      ) : (
        <button
          type="button"
          {...common}
          onClick={() => {
            if (tapped.current) tapped.current = false;
            else set(!open, 0);
          }}
        >
          {content}
        </button>
      )}

      {mounted &&
        createPortal(
          <AnimatePresence>
            {open && place && (
              // The padding bridges the gap to the chip, so the pointer can move onto the preview.
              <motion.span
                id={previewId}
                role="tooltip"
                className={styles.preview}
                style={{
                  left: place.left,
                  bottom: place.bottom,
                  width: Math.min(PREVIEW_WIDTH, window.innerWidth - EDGE * 2),
                  originY: 1,
                }}
                onPointerEnter={hover.onPointerEnter}
                onPointerLeave={hover.onPointerLeave}
                initial={{ opacity: 0, y: 4, scale: 0.96, filter: "blur(4px)" }}
                animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, y: 4, scale: 0.98, filter: "blur(2px)" }}
                transition={reduced ? INSTANT : { type: "spring", duration: 0.35, bounce: 0.15 }}
              >
                <span className={styles.previewCard}>
                  <span className={styles.previewHead}>
                    <Favicon source={source} size={18} />
                    <span className={styles.previewSite}>{source.site}</span>
                  </span>
                  <span className={styles.previewTitle}>{source.title}</span>
                  {source.snippet && (
                    <span className={styles.previewSnippet}>{source.snippet}</span>
                  )}
                </span>
              </motion.span>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </span>
  );
}

export default WebSearch;
