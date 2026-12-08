// Ported from Rare UI (https://rareui.com), github.com/swamimalode07/rare-ui.
// Copyright (c) 2026 Swami Malode. MIT + Commons Clause License Condition v1.0 + Attribution.
"use client";

import { motion, useReducedMotion, useSpring, useTransform } from "motion/react";
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react";
import styles from "./gooey-nav.module.css";

// the duration picker's spring, damped so nothing overshoots
const SPRING = { type: "spring", stiffness: 200, damping: 28, mass: 1 } as const;

// the neck has thinned to nothing by the time the gap is this far open
const NECK_BREAK = 0.22;

// nominal viewBox height; the svg stretches to whatever the tile actually is
const NECK_H = 100;

const SIZES = {
  xs: { radius: 8, separation: 14 },
  sm: { radius: 10, separation: 16 },
  // Dexera: corners stop at 10px across the app, so the larger sizes keep sm's radius.
  md: { radius: 10, separation: 20 },
  lg: { radius: 10, separation: 24 },
} as const;

export type GooeyNavSize = keyof typeof SIZES;

export type GooeyNavItem = { id: string; label: string; icon?: ReactNode };

/** Id of the tab for `id`. Give the matching `role="tabpanel"` this as `aria-labelledby`. */
export const gooeyTabId = (idPrefix: string, id: string) => `${idPrefix}-tab-${id}`;
/** Id the tab for `id` points at with `aria-controls`. Give it to the matching `role="tabpanel"`. */
export const gooeyPanelId = (idPrefix: string, id: string) => `${idPrefix}-panel-${id}`;

export type GooeyNavProps = Omit<ComponentProps<"div">, "children" | "onChange" | "role"> & {
  items: readonly GooeyNavItem[];
  /** Id of the selected item. */
  value: string;
  onValueChange: (id: string) => void;
  /** Accessible name of the tab list. */
  label: string;
  /** Prefix for tab and panel ids; see `gooeyTabId` and `gooeyPanelId`. */
  idPrefix: string;
  /**
   * Dexera: "tabs" (the default) switches tab panels; "radios" is a single choice that
   * controls no panel, such as a filter, so the items are radios with no panel ids.
   */
  semantics?: "tabs" | "radios";
  size?: GooeyNavSize;
  separation?: number;
  radius?: number;
};

// two concave curves pinching toward the middle, drawn in the gap the tiles leave
function neckPath(gap: number, span: number) {
  // a NaN or negative span would otherwise emit a path full of NaN coordinates
  if (!Number.isFinite(gap) || !Number.isFinite(span) || gap <= 0 || span <= 0) {
    return "";
  }
  const waist = NECK_H * (1 - gap / (span * NECK_BREAK));
  if (waist <= 0) return "";
  const start = span - gap;
  const mid = start + gap / 2;
  return `M${start} 0 Q${mid} ${NECK_H - waist} ${span} 0 L${span} ${NECK_H} Q${mid} ${waist} ${start} ${NECK_H} Z`;
}

type SegmentProps = {
  gap: number;
  span: number;
  hasSeam: boolean;
  leftActive: boolean;
  rightActive: boolean;
  isActive: boolean;
  reduced: boolean;
  radii: Record<string, number>;
  children: ReactNode;
};

// An SVG stop-color attribute does not resolve var(), so the stops take their color from inline style.
const stopStyle = (active: boolean) => ({
  stopColor: active ? "var(--gooey-nav-active)" : "currentColor",
});

function Segment({
  gap,
  span,
  hasSeam,
  leftActive,
  rightActive,
  isActive,
  reduced,
  radii,
  children,
}: SegmentProps) {
  const marginLeft = useSpring(gap, SPRING);
  // useId output can hold characters that are not safe inside url(#...)
  const gradientId = `gooey-neck-${useId().replace(/[^\w-]/g, "")}`;

  useEffect(() => {
    if (reduced) marginLeft.jump(gap);
    else marginLeft.set(gap);
  }, [gap, marginLeft, reduced]);

  const d = useTransform(marginLeft, (g) => neckPath(g, span));

  return (
    <motion.div
      data-slot="gooey-nav-segment"
      data-active={isActive}
      className={styles.segment}
      style={{ marginLeft }}
      initial={false}
      animate={radii}
      transition={reduced ? { duration: 0 } : SPRING}
    >
      {hasSeam && (
        <svg
          aria-hidden="true"
          width={span}
          viewBox={`0 0 ${span} ${NECK_H}`}
          preserveAspectRatio="none"
          className={styles.neck}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" x2="1">
              <stop offset="0" style={stopStyle(leftActive)} />
              <stop offset="1" style={stopStyle(rightActive)} />
            </linearGradient>
          </defs>
          <motion.path d={d} fill={`url(#${gradientId})`} />
        </svg>
      )}
      {children}
    </motion.div>
  );
}

export function GooeyNav({
  items,
  value,
  onValueChange,
  label,
  idPrefix,
  semantics = "tabs",
  size = "sm",
  separation,
  radius,
  className,
  ...props
}: GooeyNavProps) {
  const reduced = useReducedMotion() ?? false;
  const radios = semantics === "radios";
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  const active = items.findIndex((item) => item.id === value);
  // Roving tab stop: the selected tab, or the first when the value matches none.
  const focusable = active < 0 ? 0 : active;
  const span = separation ?? SIZES[size].separation;
  const corner = radius ?? SIZES[size].radius;

  const open = (seam: number) =>
    seam === 0 || seam === items.length || seam - 1 === active || seam === active;

  // Arrow keys, Home and End select and focus another tab (automatic activation).
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = items.length - 1;
    const target =
      event.key === "ArrowRight"
        ? index === last
          ? 0
          : index + 1
        : event.key === "ArrowLeft"
          ? index === 0
            ? last
            : index - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : -1;
    const item = items[target];
    if (!item) return;
    event.preventDefault();
    if (item.id !== value) onValueChange(item.id);
    tabs.current[target]?.focus();
  };

  return (
    <div
      data-slot="gooey-nav"
      data-size={size}
      role={radios ? "radiogroup" : "tablist"}
      aria-label={label}
      aria-orientation={radios ? undefined : "horizontal"}
      className={`${styles.root} ${className ?? ""}`}
      {...props}
    >
      {items.map((item, i) => {
        const isActive = i === active;

        return (
          <Segment
            key={item.id}
            // closed seams pull in a pixel so no hairline shows through
            gap={i === 0 ? 0 : open(i) ? span : -1}
            span={span}
            hasSeam={i > 0}
            leftActive={i - 1 === active}
            rightActive={isActive}
            isActive={isActive}
            reduced={reduced}
            radii={{
              borderTopLeftRadius: open(i) ? corner : 0,
              borderBottomLeftRadius: open(i) ? corner : 0,
              borderTopRightRadius: open(i + 1) ? corner : 0,
              borderBottomRightRadius: open(i + 1) ? corner : 0,
            }}
          >
            <button
              ref={(el) => {
                tabs.current[i] = el;
              }}
              type="button"
              {...(radios
                ? { role: "radio", "aria-checked": isActive }
                : {
                    role: "tab",
                    id: gooeyTabId(idPrefix, item.id),
                    "aria-selected": isActive,
                    "aria-controls": gooeyPanelId(idPrefix, item.id),
                  })}
              tabIndex={i === focusable ? 0 : -1}
              data-slot="gooey-nav-item"
              // Dexera: Arc's Tabs reads the order of its tabs from data-value.
              data-value={item.id}
              data-active={isActive}
              className={styles.tab}
              onClick={() => {
                if (!isActive) onValueChange(item.id);
              }}
              onKeyDown={(event) => onKeyDown(event, i)}
            >
              {item.icon}
              {item.label}
            </button>
          </Segment>
        );
      })}
    </div>
  );
}

export default GooeyNav;
