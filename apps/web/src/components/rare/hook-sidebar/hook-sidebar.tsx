// Ported from Rare UI (https://rareui.com), github.com/swamimalode07/rare-ui.
// Copyright (c) 2026 Swami Malode. MIT + Commons Clause License Condition v1.0 + Attribution.
"use client";

import { motion, useReducedMotion } from "motion/react";
import type { Route } from "next";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./hook-sidebar.module.css";

// Radius of the hook's curve, which also sets how far above an item's center the line stops.
const CORNER = 6;
const DASH = "repeating-linear-gradient(to top, transparent 0 2px, currentColor 2px 4px)";

export type HookSidebarItem = {
  label: string;
  href: Route | string;
  icon?: ReactNode;
};

export type HookSidebarProps = Omit<ComponentProps<"nav">, "children"> & {
  items: readonly HookSidebarItem[];
  /** Accessible name of the navigation. Rendered as a heading only with `showLabel`. */
  label?: string;
  showLabel?: boolean;
  /** Index of the current item, or -1 for none. Without it the item matching the path (or its parent) is current. */
  activeIndex?: number;
  /** Called after a link is clicked, for example to close a mobile drawer. */
  onNavigate?: () => void;
  /** Color of the active rail, as a CSS value; a semantic token such as `var(--accent)`. */
  color?: string;
  dashed?: boolean;
};

// Fallback when the caller does not compute the current item: the longest href that is the path or a parent of it.
function matchPath(items: readonly HookSidebarItem[], pathname: string | null) {
  if (!pathname) return -1;
  let best = -1;
  let length = -1;
  items.forEach((item, index) => {
    const href = item.href.split(/[?#]/)[0] ?? "";
    const parent = href.endsWith("/") ? href : `${href}/`;
    if ((pathname === href || pathname.startsWith(parent)) && href.length > length) {
      best = index;
      length = href.length;
    }
  });
  return best;
}

function Rail({
  from = 0,
  y,
  visible,
  color,
  dashed,
  className,
}: {
  from?: number;
  y: number | null;
  visible: boolean;
  color?: string;
  dashed: boolean;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const travel = reduced
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.7 };

  return (
    <motion.span
      aria-hidden="true"
      initial={false}
      style={color ? { color } : undefined}
      animate={{ opacity: visible && y !== null ? 1 : 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.2 }}
      className={`${styles.rail} ${className ?? ""}`}
    >
      <motion.span
        initial={false}
        animate={{ top: from, height: Math.max(0, (y ?? 0) - CORNER - from) }}
        transition={travel}
        style={dashed ? { backgroundImage: DASH } : { backgroundColor: "currentColor" }}
        className={styles.line}
      />
      <motion.svg
        initial={false}
        animate={{ top: (y ?? 0) - CORNER }}
        transition={travel}
        width="12"
        height="7"
        viewBox="0 0 12 7"
        fill="none"
        className={styles.hook}
      >
        <path
          d="M0.5 0a6 6 0 0 0 6 6H12"
          stroke="currentColor"
          strokeDasharray={dashed ? "2 2" : undefined}
        />
      </motion.svg>
    </motion.span>
  );
}

export function HookSidebar({
  items,
  label,
  showLabel = false,
  activeIndex,
  onNavigate,
  color = "var(--foreground)",
  dashed = true,
  className,
  ...props
}: HookSidebarProps) {
  const pathname = usePathname();
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLElement | null)[]>([]);
  const [centers, setCenters] = useState<number[]>([]);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [pointerInside, setPointerInside] = useState(false);
  const [focusInside, setFocusInside] = useState(false);

  const active = activeIndex ?? matchPath(items, pathname);

  // Rails are positioned from each link's measured center, so wrapping labels and touch sizing stay aligned.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;

    const measure = () =>
      setCenters(itemRefs.current.map((el) => (el ? el.offsetTop + el.offsetHeight / 2 : 0)));

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [items.length]);

  const activeY = active < 0 ? null : (centers[active] ?? null);
  const hoverY = hoverIndex === null ? null : (centers[hoverIndex] ?? null);

  // Above the active row the active line already covers the span, so draw only the corner.
  const hoverFrom =
    activeY !== null && hoverY !== null && hoverY <= activeY
      ? Math.max(0, hoverY - CORNER)
      : (activeY ?? 0);

  return (
    <nav
      data-slot="hook-sidebar"
      aria-label={label}
      className={`${styles.root} ${className ?? ""}`}
      {...props}
    >
      {label && showLabel && (
        <span data-slot="hook-sidebar-label" className={styles.label} aria-hidden="true">
          {label}
        </span>
      )}

      <div ref={listRef} onMouseLeave={() => setPointerInside(false)} className={styles.list}>
        <Rail
          from={hoverFrom}
          y={hoverY}
          visible={(pointerInside || focusInside) && hoverIndex !== active}
          dashed={dashed}
          className={styles.hoverRail}
        />
        <Rail y={activeY} visible={activeY !== null} color={color} dashed={dashed} />

        <ul className={styles.items}>
          {items.map((item, index) => {
            const isActive = index === active;
            return (
              <li key={`${index}-${item.href}`} className={styles.entry}>
                <Link
                  ref={(el) => {
                    itemRefs.current[index] = el;
                  }}
                  href={item.href as Route}
                  data-slot="hook-sidebar-item"
                  data-active={isActive}
                  aria-current={isActive ? "page" : undefined}
                  className={styles.item}
                  onMouseEnter={() => {
                    setHoverIndex(index);
                    setPointerInside(true);
                  }}
                  onFocus={() => {
                    setHoverIndex(index);
                    setFocusInside(true);
                  }}
                  onBlur={() => setFocusInside(false)}
                  onClick={() => onNavigate?.()}
                >
                  {item.icon && (
                    <span className={styles.icon} aria-hidden="true">
                      {item.icon}
                    </span>
                  )}
                  <span className={styles.text}>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

export default HookSidebar;
