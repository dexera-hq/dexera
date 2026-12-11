// Ported from Rare UI (https://rareui.com), github.com/swamimalode07/rare-ui.
// Copyright (c) 2026 Swami Malode. MIT + Commons Clause License Condition v1.0 + Attribution.
"use client";

import { arc } from "motion";
import { useAnimate, useReducedMotion } from "motion/react";
import type { Route } from "next";
import Link from "next/link";
import {
  type ComponentProps,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import styles from "./bounce-sidebar.module.css";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const DOT = 6;

export type BounceSidebarItem = {
  label: string;
  href: Route;
  icon?: ReactNode;
};

/** Dexera: generic over the item, so the callbacks get the caller's own items back. */
export type BounceSidebarProps<Item extends BounceSidebarItem = BounceSidebarItem> = Omit<
  ComponentProps<"nav">,
  "children"
> & {
  items: readonly Item[];
  /** Accessible name of the navigation. */
  label: string;
  /** Index of the current item, or -1 for none; the dot hides with none. */
  activeIndex: number;
  /** Dexera: called as a link is clicked, for example to close a phone drawer, or to prevent the
   *  event's default and move within the page itself. */
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>, item: Item) => void;
  /** Dexera: icons only, with the labels kept for assistive technology, for a collapsed rail. */
  iconOnly?: boolean;
  /** Dexera: false for links the caller handles in the page, which have nothing to prefetch. */
  prefetch?: boolean;
  /** Dexera: wraps each link, for example in a tooltip that names it when only its icon shows. */
  wrapLink?: (link: ReactElement, item: Item) => ReactNode;
  /** Color of the dot, as a CSS value; a semantic token. */
  dotColor?: string;
};

/** Rounds to the device's pixel grid, so the dot never blurs across two rows of pixels. */
const crisp = (value: number) => {
  const dpr = window.devicePixelRatio || 1;
  return Math.round(value * dpr) / dpr;
};

export function BounceSidebar<Item extends BounceSidebarItem>({
  items,
  label,
  activeIndex,
  onNavigate,
  iconOnly = false,
  prefetch,
  wrapLink = (link) => link,
  dotColor = "var(--foreground)",
  className,
  ...props
}: BounceSidebarProps<Item>) {
  const reduced = useReducedMotion() ?? false;
  const [dot, animate] = useAnimate<HTMLSpanElement>();
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);
  const prevY = useRef<number | null>(null);
  const [ready, setReady] = useState(false);
  const active = activeIndex >= 0 && activeIndex < items.length ? activeIndex : -1;
  // Dexera: read by the layout snap, which outlives the render it was set up in.
  const activeRef = useRef(active);
  activeRef.current = active;

  const targetY = (index: number) => {
    const el = itemRefs.current[index];
    if (!el) return null;
    return crisp(el.offsetTop + el.offsetHeight / 2 - DOT / 2);
  };

  // Dexera: the dot also snaps, without a hop, when the list's layout changes (a font loading,
  // the rail collapsing, the sidebar resizing), so it always sits on the current row.
  useIsomorphicLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    let cancelled = false;
    const snap = () => {
      const current = activeRef.current;
      if (cancelled || !dot.current || current < 0) return;
      const toY = targetY(current);
      if (toY === null) return;
      animate(dot.current, { x: 0, y: toY }, { duration: 0 });
      prevY.current = toY;
      setReady(true);
    };
    snap();
    void document.fonts?.ready.then(snap);
    const observer = new ResizeObserver(snap);
    observer.observe(list);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [items.length, iconOnly]);

  // The hop runs when the current row changes.
  useEffect(() => {
    if (!dot.current || active < 0) return;
    const toY = targetY(active);
    if (toY === null) return;
    const fromY = prevY.current;
    prevY.current = toY;
    if (fromY === null || reduced) {
      animate(dot.current, { x: 0, y: toY }, { duration: 0 });
      setReady(true);
      return;
    }
    const delta = toY - fromY;
    if (delta === 0) return;
    // The dot hops along an arc whose bulge shrinks with the distance, so a far jump stays low.
    const path = arc({
      strength: Math.min(0.8, 14 / Math.abs(delta)),
      direction: delta > 0 ? "ccw" : "cw",
    });
    animate(dot.current, { x: 0, y: toY }, { duration: 0.25, ease: "easeOut", path });
  }, [active, animate, dot, reduced]);

  return (
    <nav
      data-slot="bounce-sidebar"
      aria-label={label}
      className={`${styles.root} ${className ?? ""}`}
      {...props}
    >
      {/* Dexera: the dot sits beside the list, not in it, as a list holds only items. Each row's
          offsetTop is measured from this box. */}
      <div ref={listRef} className={styles.track} data-icon-only={iconOnly || undefined}>
        <span
          ref={dot}
          aria-hidden="true"
          className={styles.dot}
          style={{
            width: DOT,
            height: DOT,
            backgroundColor: dotColor,
            opacity: ready && active >= 0 ? 1 : 0,
          }}
        />
        <ul className={styles.list}>
          {items.map((item, index) => {
            const isActive = index === active;
            const link = (
              <Link
                href={item.href}
                prefetch={prefetch}
                data-slot="bounce-sidebar-item"
                data-active={isActive}
                aria-current={isActive ? "page" : undefined}
                onClick={(event) => onNavigate?.(event, item)}
                className={styles.item}
              >
                {item.icon && (
                  <span className={styles.icon} aria-hidden="true">
                    {item.icon}
                  </span>
                )}
                <span className={iconOnly ? styles.srOnly : styles.text}>{item.label}</span>
              </Link>
            );
            return (
              <li
                key={item.href}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                className={styles.entry}
              >
                {wrapLink(link, item)}
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

export default BounceSidebar;
