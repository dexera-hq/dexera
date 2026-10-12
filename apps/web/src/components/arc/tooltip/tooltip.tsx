"use client";

import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { ComponentPropsWithoutRef, ReactElement, ReactNode } from "react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { motionTokens } from "../lib/motion-tokens";
import styles from "./tooltip.module.css";

/** Dexera: other props and the ref pass to the trigger, so a tooltip's button can itself be
 *  another layer's trigger, such as a menu's (`<DropdownMenu trigger={<Tooltip>…</Tooltip>}>`). */
export interface TooltipProps
  extends Omit<ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger>, "content" | "children"> {
  content: ReactNode;
  children: ReactElement;
  side?: "top" | "bottom" | "left" | "right";
  /** Dexera: contextual surfaces can use the original Arc or chart-tooltip appearance. */
  appearance?: "compact" | "arc" | "chart";
  /** Dexera: informational triggers can toggle the same tooltip on click or tap. */
  openOnPress?: boolean;
}

const DELAY = 250;
const SKIP_WINDOW = 300;
/** Dexera: how long after a layer closes a pointer enter still counts as the layer's doing. */
const SETTLE = 200;

/* Every Tooltip brings its own provider, so the skip window is shared here: while any tooltip is open, and briefly after the last one closes, the next opens without delay or travel. */
let warm = false;
let openCount = 0;
let coolTimer = 0;
const listeners = new Set<() => void>();
const warmth = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => warm,
  set(next: boolean) {
    if (warm === next) return;
    warm = next;
    listeners.forEach((listener) => listener());
  },
  opened() {
    openCount += 1;
    window.clearTimeout(coolTimer);
    warmth.set(true);
  },
  closed() {
    openCount = Math.max(0, openCount - 1);
    if (openCount) return;
    window.clearTimeout(coolTimer);
    coolTimer = window.setTimeout(() => warmth.set(false), SKIP_WINDOW);
  },
};

/** String content crossfades when it changes while open, and the bubble springs to the new text size. */
function TooltipText({ text }: { text: string }) {
  const reduced = useReducedMotion();
  const measure = useRef<HTMLSpanElement>(null);
  const measured = useRef<string | null>(null);
  const [size, setSize] = useState<{ width: number; height: number; animate: boolean } | null>(
    null,
  );
  useLayoutEffect(() => {
    const node = measure.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const box = entry.borderBoxSize?.[0];
      const current = node.textContent;
      const animate = measured.current !== null && measured.current !== current;
      measured.current = current;
      setSize({
        width: Math.ceil(box?.inlineSize ?? node.offsetWidth),
        height: Math.ceil(box?.blockSize ?? node.offsetHeight),
        animate,
      });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <motion.span
      className={styles.text}
      initial={false}
      animate={size ? { width: size.width, height: size.height } : undefined}
      transition={size?.animate && !reduced ? motionTokens.spring.morph : { duration: 0 }}
    >
      <span ref={measure} className={styles.measure} aria-hidden="true">
        {text}
      </span>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={text}
          className={styles.line}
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
                    duration: motionTokens.duration.instant,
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

/** Whether the trigger has a menu, popover or dialog of its own open. */
const expanded = (node: HTMLElement | null) => node?.getAttribute("aria-expanded") === "true";

export const Tooltip = forwardRef<HTMLButtonElement, TooltipProps>(function Tooltip(
  {
    content,
    children,
    side = "top",
    appearance = "compact",
    openOnPress = false,
    onPointerDown,
    onPointerEnter,
    onKeyDown,
    onClick,
    ...trigger
  },
  ref,
) {
  const isWarm = useSyncExternalStore(warmth.subscribe, warmth.get, () => false);
  // Controlled so the instant flag lands in the same render that mounts the content (Radix reports uncontrolled changes a frame late).
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  useEffect(() => {
    if (!open) return;
    warmth.opened();
    return warmth.closed;
  }, [open]);

  // Dexera: pressing the trigger, or a layer opening from it, hides the tooltip. It stays hidden
  // while the layer is open and when focus comes back from it, until the pointer enters the
  // trigger again or the keyboard moves focus (Tab). A modal layer turns pointer events off while
  // open, so closing it fires an enter on the trigger under a still pointer; that one is ignored.
  const node = useRef<HTMLButtonElement | null>(null);
  const hushed = useRef(false);
  const closedAt = useRef(0);
  const hush = useCallback(() => {
    hushed.current = true;
    setOpen(false);
  }, []);
  const setRef = useCallback(
    (element: HTMLButtonElement | null) => {
      node.current = element;
      if (typeof ref === "function") ref(element);
      else if (ref) ref.current = element;
    },
    [ref],
  );
  useEffect(() => {
    const element = node.current;
    if (!element) return;
    const observer = new MutationObserver(() => {
      if (expanded(element)) hush();
      else closedAt.current = performance.now();
    });
    observer.observe(element, { attributes: true, attributeFilter: ["aria-expanded"] });
    const onTab = (event: KeyboardEvent) => {
      if (event.key === "Tab" && !expanded(element)) hushed.current = false;
    };
    document.addEventListener("keydown", onTab, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", onTab, true);
    };
  }, [hush]);
  return (
    <TooltipPrimitive.Provider delayDuration={DELAY} skipDelayDuration={0}>
      <TooltipPrimitive.Root
        open={open}
        delayDuration={isWarm ? 0 : DELAY}
        onOpenChange={(next) => {
          if (next && hushed.current) return;
          if (next) setInstant(warmth.get());
          setOpen(next);
        }}
      >
        <TooltipPrimitive.Trigger
          asChild
          ref={setRef}
          {...trigger}
          onPointerDown={(event) => {
            if (openOnPress) event.preventDefault();
            else hush();
            onPointerDown?.(event);
          }}
          onPointerEnter={(event) => {
            if (!expanded(node.current) && performance.now() - closedAt.current > SETTLE)
              hushed.current = false;
            onPointerEnter?.(event);
          }}
          onKeyDown={(event) => {
            if (!openOnPress && (event.key === "Enter" || event.key === " ")) hush();
            onKeyDown?.(event);
          }}
          onClick={(event) => {
            onClick?.(event);
            if (!openOnPress || event.defaultPrevented) return;
            // Prevent Radix's click-to-dismiss so a touch can open the same native bubble.
            event.preventDefault();
            hushed.current = false;
            setInstant(warmth.get());
            setOpen((current) => !current);
          }}
        >
          {children}
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            className={[
              styles.tooltip,
              appearance === "arc" && styles.arc,
              appearance === "chart" && styles.chart,
            ]
              .filter(Boolean)
              .join(" ")}
            data-instant={instant || undefined}
            side={side}
            sideOffset={8}
            collisionPadding={12}
            onPointerDownOutside={(event) => {
              // A repeated tap must reach the trigger's toggle before outside-dismiss closes it.
              if (openOnPress && node.current?.contains(event.detail.originalEvent.target as Node))
                event.preventDefault();
            }}
          >
            {typeof content === "string" || typeof content === "number" ? (
              <TooltipText text={String(content)} />
            ) : (
              content
            )}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
});

export default Tooltip;
