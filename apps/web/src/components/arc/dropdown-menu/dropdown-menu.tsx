"use client";

import * as DropdownPrimitive from "@radix-ui/react-dropdown-menu";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { FocusEvent, ReactElement, ReactNode } from "react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "../lib/icons";
import { motionTokens } from "../lib/motion-tokens";
import styles from "./dropdown-menu.module.css";

export interface DropdownItem {
  label: string;
  onSelect?: () => void;
  disabled?: boolean;
  icon?: ReactNode;
  destructive?: boolean;
  separatorBefore?: boolean;
  /** Dexera: set to make the item a checkbox (`menuitemcheckbox`) with a check at its end. */
  checked?: boolean;
  /** Dexera: the item's value in a menu with a `value` (its label when not set). */
  value?: string;
}
export interface DropdownMenuProps {
  /** The trigger's text, or the menu's accessible name when `trigger` is set. */
  label: string;
  items: DropdownItem[];
  icon?: ReactNode;
  /** Dexera: a button of your own in place of the labelled trigger, such as an icon button. */
  trigger?: ReactElement;
  /** Dexera: where the menu opens against the trigger. */
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  disabled?: boolean;
  /** Dexera: runs as the menu closes, before focus returns to the trigger; prevent the event's
   *  default to send focus elsewhere, such as back to the text an item changed. */
  onCloseAutoFocus?: (event: Event) => void;
  /** Dexera: runs as the menu opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** Dexera: makes the items one choice (`menuitemradio`), the item with this value checked. */
  value?: string;
}

type Highlight = { top: number; height: number; danger: boolean; glide: boolean };

/** A new trigger label rises in while the old one leaves, and the trigger width springs to the measured text instead of snapping. */
function TriggerLabel({ text }: { text: string }) {
  const reduced = useReducedMotion();
  const measure = useRef<HTMLSpanElement>(null);
  const measured = useRef<string | null>(null);
  const [size, setSize] = useState<{ width: number | "auto"; animate: boolean }>({
    width: "auto",
    animate: false,
  });
  useLayoutEffect(() => {
    const node = measure.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const current = node.textContent;
      // Only a text change morphs; the first measure and font swaps settle instantly.
      const animate = measured.current !== null && measured.current !== current;
      measured.current = current;
      setSize({
        width: Math.ceil(entry.borderBoxSize?.[0]?.inlineSize ?? node.offsetWidth),
        animate,
      });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <motion.span
      className={styles.label}
      initial={false}
      animate={{ width: size.width }}
      transition={size.animate && !reduced ? motionTokens.spring.morph : { duration: 0 }}
    >
      <span ref={measure} className={styles.labelMeasure} aria-hidden="true">
        {text}
      </span>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={text}
          className={styles.labelText}
          initial={
            reduced
              ? false
              : { opacity: 0, y: "0.3em", filter: `blur(${motionTokens.blur.soft}px)` }
          }
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          exit={
            reduced
              ? { opacity: 0, transition: { duration: 0 } }
              : {
                  opacity: 0,
                  y: "-0.3em",
                  filter: `blur(${motionTokens.blur.subtle}px)`,
                  transition: {
                    duration: motionTokens.duration.fast,
                    ease: [...motionTokens.ease.standard],
                  },
                }
          }
          transition={{
            duration: motionTokens.duration.standard,
            ease: [...motionTokens.ease.enter],
          }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </motion.span>
  );
}

export function DropdownMenu({
  label,
  items: liveItems,
  icon,
  trigger,
  side = "bottom",
  align = "end",
  disabled,
  onCloseAutoFocus,
  onOpenChange,
  value: liveValue,
}: DropdownMenuProps) {
  // Dexera: a pick that changes the items (a check, the chosen radio) lands as the menu closes;
  // the menu keeps showing what it showed while open until its exit ends.
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState({ items: liveItems, value: liveValue });
  if (open && (held.items !== liveItems || held.value !== liveValue)) {
    setHeld({ items: liveItems, value: liveValue });
  }
  const { items, value } = open ? { items: liveItems, value: liveValue } : held;
  const reduced = useReducedMotion();
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  // Dexera: a checked item, as a checkbox or the chosen radio, ends in a check.
  const check = (
    <DropdownPrimitive.ItemIndicator className={styles.check}>
      <Check size={15} strokeWidth={2} aria-hidden="true" />
    </DropdownPrimitive.ItemIndicator>
  );
  // Dexera: with a `value`, the items are one choice.
  const choice = (rows: ReactNode[]) =>
    value === undefined ? (
      rows
    ) : (
      <DropdownPrimitive.RadioGroup value={value}>{rows}</DropdownPrimitive.RadioGroup>
    );
  const pointer = useRef(false);
  const clearTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(clearTimer.current), []);
  // Radix focuses the highlighted item (pointer or keyboard) and the content when the pointer leaves an item.
  function onMenuFocus(event: FocusEvent<HTMLDivElement>) {
    const item =
      event.target instanceof HTMLElement
        ? event.target.closest<HTMLElement>('[role^="menuitem"]')
        : null;
    window.clearTimeout(clearTimer.current);
    if (!item) {
      // A short grace period keeps the highlight gliding across separators and item gaps.
      clearTimer.current = window.setTimeout(() => setHighlight(null), pointer.current ? 70 : 0);
      return;
    }
    const next = {
      top: item.offsetTop,
      height: item.offsetHeight,
      danger: item.dataset.tone === "danger",
    };
    const glide = pointer.current;
    setHighlight((current) => ({ ...next, glide: glide && current !== null }));
  }
  return (
    <DropdownPrimitive.Root
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
        if (next) {
          window.clearTimeout(clearTimer.current);
          setHighlight(null);
        }
      }}
    >
      {trigger ? (
        <DropdownPrimitive.Trigger asChild disabled={disabled}>
          {trigger}
        </DropdownPrimitive.Trigger>
      ) : (
        <DropdownPrimitive.Trigger className={styles.trigger} type="button" disabled={disabled}>
          {icon && (
            <span className={styles.triggerIcon} aria-hidden="true">
              {icon}
            </span>
          )}
          <TriggerLabel text={label} />
          <ChevronDown className={styles.chevron} size={15} strokeWidth={1.8} aria-hidden="true" />
        </DropdownPrimitive.Trigger>
      )}
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content
          className={styles.menu}
          aria-label={trigger ? label : undefined}
          side={side}
          sideOffset={6}
          align={align}
          collisionPadding={12}
          loop
          onCloseAutoFocus={onCloseAutoFocus}
          onFocus={onMenuFocus}
          onPointerMoveCapture={() => {
            pointer.current = true;
          }}
          onKeyDownCapture={() => {
            pointer.current = false;
          }}
        >
          {/* One highlight glides between items for the pointer and jumps instantly for the keyboard. */}
          <motion.span
            className={styles.highlight}
            data-tone={highlight?.danger ? "danger" : undefined}
            aria-hidden="true"
            initial={false}
            animate={
              highlight
                ? { y: highlight.top, height: highlight.height, opacity: 1 }
                : { opacity: 0 }
            }
            transition={{
              default: highlight?.glide && !reduced ? motionTokens.spring.snappy : { duration: 0 },
              opacity: { duration: reduced ? 0 : 0.08 },
            }}
          />
          {choice(
            items.map((item, index) => {
              const props = {
                className: [styles.item, item.destructive ? styles.destructive : ""]
                  .filter(Boolean)
                  .join(" "),
                "data-tone": item.destructive ? "danger" : undefined,
                style: { "--i": index },
                disabled: item.disabled,
                // Dexera: a pick closes the menu, in the same update as its change (Radix runs it
                // synchronously while the menu is still open), so the menu keeps what it showed.
                onSelect: () => {
                  setOpen(false);
                  item.onSelect?.();
                },
              };
              const content = (
                <>
                  {item.icon && (
                    <span className={styles.icon} aria-hidden="true">
                      {item.icon}
                    </span>
                  )}
                  {item.label}
                </>
              );
              return (
                <Fragment key={item.label}>
                  {item.separatorBefore && (
                    <DropdownPrimitive.Separator className={styles.separator} />
                  )}
                  {value !== undefined ? (
                    <DropdownPrimitive.RadioItem {...props} value={item.value ?? item.label}>
                      {content}
                      {check}
                    </DropdownPrimitive.RadioItem>
                  ) : item.checked === undefined ? (
                    <DropdownPrimitive.Item {...props}>{content}</DropdownPrimitive.Item>
                  ) : (
                    <DropdownPrimitive.CheckboxItem {...props} checked={item.checked}>
                      {content}
                      {check}
                    </DropdownPrimitive.CheckboxItem>
                  )}
                </Fragment>
              );
            }),
          )}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>
  );
}

export default DropdownMenu;
