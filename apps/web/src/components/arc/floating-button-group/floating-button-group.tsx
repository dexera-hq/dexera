"use client";

import type { TargetAndTransition } from "motion/react";
import {
  AnimatePresence,
  animate,
  motion,
  useIsPresent,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import type { CSSProperties, FocusEvent, KeyboardEvent, ReactNode } from "react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { motionTokens } from "../lib/motion-tokens";
import { Tooltip } from "../tooltip/tooltip";
import styles from "./floating-button-group.module.css";

export type FloatingButtonGroupVariant = "muted" | "floating";
export type FloatingButtonGroupSize = "sm" | "md";
export type FloatingButtonGroupOrientation = "horizontal" | "vertical";

export interface FloatingButtonGroupAction {
  type?: "action";
  /** Stable key, also passed to onAction. */
  id: string;
  /** Visible label, and the accessible name when the item shows only its icon. */
  label: string;
  icon?: ReactNode;
  /** Shows only the icon. The label moves into a tooltip and the accessible name. Overrides the group's iconOnly. */
  iconOnly?: boolean;
  onSelect?: () => void;
  disabled?: boolean;
  /** Marks an action that switches a mode on, such as Present. Sets aria-pressed and keeps a quiet tint while on. */
  pressed?: boolean;
  /** Dexera: marks an action that opens a panel of its own, such as a color picker in a popover. Sets aria-haspopup and
   *  aria-expanded (which keeps its tooltip away while the panel is open) and the pressed tint while open. */
  expanded?: boolean;
  /** A shortcut hint shown in the tooltip, such as "⌘Z". The component does not bind the key. */
  shortcut?: string;
  /** Other labels this item can switch to, such as ["Copied"] for Share. The button keeps the width of the widest, so a label change never moves anything. */
  reserveLabels?: readonly string[];
  /** Dexera: a small control at the button's end, such as the arrow that opens a menu of related actions. It shows while
   *  the button is hovered or has keyboard focus, while its menu is open, and always on touch screens. */
  adornment?: ReactNode;
}

export interface FloatingButtonGroupSeparator {
  type: "separator";
  id?: string;
}

export type FloatingButtonGroupItem = FloatingButtonGroupAction | FloatingButtonGroupSeparator;

export interface FloatingButtonGroupProps {
  items: readonly FloatingButtonGroupItem[];
  /** Accessible name of the toolbar, such as "Board actions". */
  label: string;
  /** muted sits quietly on a page; floating raises the tray with the floating shadow for overlays such as a selection toolbar. */
  variant?: FloatingButtonGroupVariant;
  size?: FloatingButtonGroupSize;
  orientation?: FloatingButtonGroupOrientation;
  /** Shows every item as an icon only, with its label in a tooltip. Items with their own iconOnly win. */
  iconOnly?: boolean;
  /** Side of the item tooltips. Defaults to top for a row and right for a column. */
  tooltipSide?: "top" | "bottom" | "left" | "right";
  /** Called with the item id after the item's own onSelect. */
  onAction?: (id: string) => void;
  className?: string;
  style?: CSSProperties;
  /** Dexera: content at the tray's start, before the buttons and outside their keyboard order, such as the grip that drags a
   *  floating toolbar. It shares the tray, so it takes the group's size (`--fbg-h`) and surface. */
  leading?: ReactNode;
}

const isAction = (item: FloatingButtonGroupItem): item is FloatingButtonGroupAction =>
  item.type !== "separator";
const standard = [...motionTokens.ease.standard] as [number, number, number, number];
const enter = [...motionTokens.ease.enter] as [number, number, number, number];

const rest: TargetAndTransition = { opacity: 1, y: 0, filter: "blur(0px)" };
const textIn: TargetAndTransition = {
  opacity: 0,
  y: 4,
  filter: `blur(${motionTokens.blur.soft}px)`,
};
const textOut: TargetAndTransition = {
  opacity: 0,
  y: -3,
  filter: `blur(${motionTokens.blur.soft}px)`,
  transition: { duration: motionTokens.duration.fast, ease: standard },
};
const fadeIn: TargetAndTransition = { opacity: 0 };
const fadeOut: TargetAndTransition = {
  opacity: 0,
  transition: { duration: motionTokens.duration.instant },
};

function Phase({ children, reduced }: { children: ReactNode; reduced: boolean }) {
  const present = useIsPresent();
  return (
    <motion.span
      className={styles.phase}
      aria-hidden={present ? undefined : true}
      initial={reduced ? fadeIn : textIn}
      animate={rest}
      exit={reduced ? fadeOut : textOut}
      transition={{
        duration: reduced ? motionTokens.duration.instant : motionTokens.duration.standard,
        ease: enter,
      }}
    >
      {children}
    </motion.span>
  );
}

/**
 * Icon and label. Every label the item can show is laid out invisibly in the same grid cell, so the button always has the width
 * of the widest one: a label change crossfades in place and never resizes the button, its neighbours or the tray.
 */
function ItemBody({
  label,
  icon,
  iconOnly,
  reserve,
  reduced,
}: {
  label: string;
  icon?: ReactNode;
  iconOnly: boolean;
  reserve: readonly string[];
  reduced: boolean;
}) {
  const ghosts = iconOnly ? [] : Array.from(new Set([label, ...reserve]));
  return (
    <span className={styles.slot}>
      {ghosts.map((text) => (
        <span key={text} className={styles.ghost} aria-hidden="true">
          {icon ? <span className={styles.iconSpace} /> : null}
          <span className={styles.text}>{text}</span>
        </span>
      ))}
      <AnimatePresence initial={false}>
        <Phase key={label} reduced={reduced}>
          {icon ? (
            <span className={styles.icon} aria-hidden="true">
              {icon}
            </span>
          ) : null}
          {iconOnly ? null : <span className={styles.text}>{label}</span>}
        </Phase>
      </AnimatePresence>
    </span>
  );
}

function TipContent({ label, shortcut }: { label: string; shortcut?: string }) {
  return (
    <span className={styles.tip}>
      {label}
      {shortcut ? <kbd className={styles.kbd}>{shortcut}</kbd> : null}
    </span>
  );
}

/**
 * Separate soft buttons in a quiet tray. One shared highlight morphs, in position and size, to whichever button the pointer
 * or keyboard focus is on, fades when the pointer leaves the tray, and settles darker in place while a button is pressed.
 * It is the toolbar's only hover and focus indicator. Arrow keys move focus, Home and End jump to the ends, Enter and Space act.
 */
export function FloatingButtonGroup({
  items,
  label,
  variant = "muted",
  size = "md",
  orientation = "horizontal",
  iconOnly: groupIconOnly = false,
  tooltipSide,
  onAction,
  className,
  style,
  leading,
}: FloatingButtonGroupProps) {
  const reduced = useReducedMotion() ?? false;
  const tray = useRef<HTMLDivElement>(null);
  const nodes = useRef(new Map<string, HTMLButtonElement>());
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [pressing, setPressing] = useState(false);
  const [tabStop, setTabStop] = useState<string | null>(null);

  const actions = items.filter(isAction);
  const byId = new Map(actions.map((action) => [action.id, action]));
  const enabled = (id: string | null) => !!id && !!byId.get(id) && !byId.get(id)?.disabled;
  // Pointer wins over keyboard focus while it is in the tray; a disabled item under the pointer hands back to focus.
  const activeId = enabled(hoverId) ? hoverId : focusId && byId.has(focusId) ? focusId : null;
  const stop = enabled(tabStop)
    ? tabStop
    : (actions.find((action) => !action.disabled)?.id ?? null);
  const vertical = orientation === "vertical";
  const side = tooltipSide ?? (vertical ? "right" : "top");
  const idsKey = actions.map((action) => action.id).join("\u0000");

  // The highlight lives in motion values so moving it never re-renders the buttons.
  const x = useMotionValue(0),
    y = useMotionValue(0),
    width = useMotionValue(0),
    height = useMotionValue(0);
  const opacity = useMotionValue(0),
    scale = useMotionValue(1);
  const traveling = useRef(false);
  const activeRef = useRef(activeId);
  const pressingRef = useRef(pressing);

  /** The button's box in tray coordinates, exact to the device pixel (offsetLeft rounds to whole pixels) and free of ancestor transforms. */
  const measure = useCallback((node: HTMLElement) => {
    const root = tray.current;
    if (!root) return null;
    const outer = root.getBoundingClientRect(),
      box = node.getBoundingClientRect();
    const unscale = outer.width ? root.offsetWidth / outer.width : 1;
    const dpr = window.devicePixelRatio || 1;
    const snap = (value: number) => Math.round(value * unscale * dpr) / dpr;
    return {
      x: snap(box.left - outer.left) - root.clientLeft,
      y: snap(box.top - outer.top) - root.clientTop,
      width: snap(box.width),
      height: snap(box.height),
    };
  }, []);

  const place = useCallback(
    (id: string | null, mode: "move" | "follow") => {
      const node = id ? nodes.current.get(id) : undefined;
      if (!node) {
        animate(opacity, 0, {
          duration: reduced ? motionTokens.duration.instant : motionTokens.duration.standard,
          ease: standard,
        });
        return;
      }
      const rect = measure(node);
      if (!rect) return;
      const visible = opacity.get() > 0.15;
      // Travel between buttons on the morph spring. Appearing from nothing, and every move with reduced motion, lands in place.
      const travel = !reduced && visible && (mode === "move" || traveling.current);
      if (travel) {
        traveling.current = true;
        animate(x, rect.x, motionTokens.spring.morph);
        animate(y, rect.y, motionTokens.spring.morph);
        animate(width, rect.width, motionTokens.spring.morph);
        animate(height, rect.height, {
          ...motionTokens.spring.morph,
          onComplete: () => {
            traveling.current = false;
          },
        });
      } else {
        traveling.current = false;
        x.jump(rect.x);
        y.jump(rect.y);
        width.jump(rect.width);
        height.jump(rect.height);
        if (!visible && !reduced) {
          scale.jump(0.94);
          animate(scale, pressingRef.current ? 0.965 : 1, motionTokens.spring.snappy);
        }
      }
      if (opacity.get() !== 1)
        animate(opacity, 1, {
          duration: reduced ? motionTokens.duration.instant : motionTokens.duration.fast,
          ease: standard,
        });
    },
    [height, measure, opacity, reduced, scale, width, x, y],
  );

  useLayoutEffect(() => {
    activeRef.current = activeId;
    place(activeId, "move");
  }, [activeId, place]);

  useEffect(() => {
    pressingRef.current = pressing;
    animate(
      scale,
      pressing && activeId ? 0.965 : 1,
      reduced ? { duration: 0 } : motionTokens.spring.snappy,
    );
  }, [activeId, pressing, reduced, scale]);

  // A font that loads or a container that reflows moves the buttons; the highlight follows without travel.
  useEffect(() => {
    const root = tray.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (activeRef.current) place(activeRef.current, "follow");
    });
    observer.observe(root);
    nodes.current.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [idsKey, place]);

  // A native listener, because React bubbles pointer events through portals: moving from a button onto its tooltip
  // would not count as leaving the tray, and the highlight would stay behind.
  useEffect(() => {
    const root = tray.current;
    if (!root) return;
    const leave = () => {
      setHoverId(null);
      setPressing(false);
    };
    root.addEventListener("pointerleave", leave);
    return () => root.removeEventListener("pointerleave", leave);
  }, []);

  const buttons = () =>
    Array.from(tray.current?.querySelectorAll<HTMLButtonElement>("[data-fbg-item]") ?? []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = buttons();
    const index = all.findIndex((node) => node === document.activeElement);
    if (index < 0) return;
    const next = vertical ? "ArrowDown" : "ArrowRight";
    const previous = vertical ? "ArrowUp" : "ArrowLeft";
    const usable = (node: HTMLButtonElement) => node.getAttribute("aria-disabled") !== "true";
    let target: HTMLButtonElement | undefined;
    if (event.key === "Home") target = all.find(usable);
    else if (event.key === "End") target = [...all].reverse().find(usable);
    else if (event.key === next || event.key === previous) {
      const step = event.key === next ? 1 : -1;
      for (let offset = 1; offset <= all.length; offset += 1) {
        const candidate = all[(index + step * offset + all.length * offset) % all.length]!;
        if (usable(candidate)) {
          target = candidate;
          break;
        }
      }
    } else return;
    event.preventDefault();
    if (!target) return;
    // The keyboard takes the highlight back until the pointer moves again.
    setHoverId(null);
    target.focus();
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (tray.current?.contains(event.relatedTarget as Node | null)) return;
    setFocusId(null);
    setPressing(false);
  };

  const classes = [
    styles.group,
    styles[variant],
    styles[size],
    vertical ? styles.vertical : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      ref={tray}
      className={classes}
      style={style}
      role="toolbar"
      aria-label={label}
      aria-orientation={orientation}
      data-variant={variant}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    >
      <motion.span
        className={styles.highlight}
        data-pressing={pressing && activeId ? "" : undefined}
        style={{ x, y, width, height, opacity, scale }}
        aria-hidden="true"
      />
      {leading}
      {items.map((item, position) => {
        if (!isAction(item))
          return (
            <span
              key={item.id ?? `separator-${position}`}
              className={styles.separator}
              role="separator"
              aria-orientation={vertical ? "horizontal" : "vertical"}
            />
          );
        const {
          id,
          label: itemLabel,
          icon,
          onSelect,
          disabled = false,
          pressed,
          expanded,
          shortcut,
          reserveLabels = [],
          adornment,
        } = item;
        const iconOnly = !!icon && (item.iconOnly ?? groupIconOnly);
        const button = (
          <button
            ref={(node) => {
              if (node) nodes.current.set(id, node);
              else nodes.current.delete(id);
            }}
            type="button"
            className={styles.item}
            data-fbg-item=""
            data-active={activeId === id ? "" : undefined}
            data-icon={icon ? "" : undefined}
            data-icon-only={iconOnly ? "" : undefined}
            aria-label={itemLabel}
            aria-pressed={pressed === undefined ? undefined : pressed}
            aria-haspopup={expanded === undefined ? undefined : "dialog"}
            aria-expanded={expanded}
            aria-disabled={disabled || undefined}
            tabIndex={stop === id ? 0 : -1}
            onPointerMove={(event) => {
              if (event.pointerType === "mouse" || event.pointerType === "pen") setHoverId(id);
            }}
            onPointerDown={(event) => {
              if (disabled || event.button !== 0) return;
              setHoverId(id);
              setPressing(true);
            }}
            onPointerUp={() => setPressing(false)}
            onPointerCancel={() => setPressing(false)}
            onPointerLeave={() => setPressing(false)}
            onKeyDown={(event) => {
              if ((event.key === "Enter" || event.key === " ") && !event.repeat && !disabled)
                setPressing(true);
            }}
            onKeyUp={(event) => {
              if (event.key === "Enter" || event.key === " ") setPressing(false);
            }}
            onFocus={(event) => {
              setTabStop(id);
              let keyboard = false;
              try {
                keyboard = event.currentTarget.matches(":focus-visible");
              } catch {
                keyboard = false;
              }
              setFocusId(keyboard ? id : null);
            }}
            onClick={() => {
              if (disabled) return;
              onSelect?.();
              onAction?.(id);
            }}
          >
            <ItemBody
              label={itemLabel}
              icon={icon}
              iconOnly={iconOnly}
              reserve={reserveLabels}
              reduced={reduced}
            />
          </button>
        );
        // Tooltips render no wrapper element, so a tooltip never moves a button out of the tray.
        // Dexera: every side uses the app's Tooltip, so a column's tips look like all the others.
        const control =
          !iconOnly && !shortcut ? (
            button
          ) : (
            <Tooltip side={side} content={<TipContent label={itemLabel} shortcut={shortcut} />}>
              {button}
            </Tooltip>
          );
        // Dexera: an adorned button shares a wrapper with its adornment; the highlight still measures the button itself.
        if (!adornment) return <Fragment key={id}>{control}</Fragment>;
        return (
          <span key={id} className={styles.adorned}>
            {control}
            <span className={styles.adornment}>{adornment}</span>
          </span>
        );
      })}
    </div>
  );
}

export default FloatingButtonGroup;
