"use client";
// beui.dev/components/motion/popover-morph

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  cloneElement,
  createContext,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { usePopoverPortalPosition } from "@/components/beui/popover-position";
import { EASE_OUT, SPRING_PANEL } from "@/lib/beui/ease";
import { cn } from "@/lib/utils";

type Side = "top" | "bottom" | "left" | "right";
type Align = "start" | "end";
const VIEWPORT_PADDING = 8;

type MorphContextValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
  triggerId: string;
  contentId: string;
  triggerRef: React.MutableRefObject<HTMLElement | null>;
  registerTrigger: (node: HTMLElement | null) => void;
  contentRef: React.MutableRefObject<HTMLDivElement | null>;
};

const MorphContext = createContext<MorphContextValue | null>(null);

function useMorphContext(component: string) {
  const context = useContext(MorphContext);
  if (!context) throw new Error(`${component} must be used within <MorphPopover>`);
  return context;
}

export interface MorphPopoverProps {
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

export function MorphPopover({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  className,
}: MorphPopoverProps) {
  const baseId = useId();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : internalOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (!controlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );
  const toggle = useCallback(() => setOpen(!open), [setOpen, open]);
  const anchorRef = useMemo<React.MutableRefObject<HTMLElement | null>>(
    () => ({ current: trigger ?? root }),
    [root, trigger],
  );

  const close = useCallback(() => {
    setOpen(false);
    const focused = document.activeElement;
    const inPanel = focused instanceof HTMLElement && contentRef.current?.contains(focused);
    if (!inPanel) return;
    const restore = trigger ?? (root && root.tabIndex >= 0 ? root : null);
    restore?.focus();
  }, [root, setOpen, trigger]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (root && !root.contains(target) && !contentRef.current?.contains(target)) close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [close, open, root]);

  const context = useMemo<MorphContextValue>(
    () => ({
      open,
      setOpen,
      toggle,
      triggerId: `${baseId}-trigger`,
      contentId: `${baseId}-content`,
      triggerRef: anchorRef,
      registerTrigger: setTrigger,
      contentRef,
    }),
    [anchorRef, baseId, open, setOpen, toggle],
  );

  return (
    <MorphContext.Provider value={context}>
      <div ref={setRoot} className={cn("relative inline-flex", className)}>
        {children}
      </div>
    </MorphContext.Provider>
  );
}

export interface MorphPopoverTriggerProps {
  children: ReactElement;
}

function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === "function") ref(node);
      else if (ref && typeof ref === "object")
        (ref as React.MutableRefObject<T | null>).current = node;
    }
  };
}

export function MorphPopoverTrigger({ children }: MorphPopoverTriggerProps) {
  const context = useMorphContext("MorphPopoverTrigger");
  if (!isValidElement(children)) return children;

  const child = children as ReactElement<Record<string, unknown>>;
  const childOnClick = child.props.onClick as ((event: unknown) => void) | undefined;
  const childRef = (child.props as { ref?: Ref<HTMLElement> }).ref;

  return cloneElement(child, {
    id: context.triggerId,
    ref: mergeRefs(childRef, context.registerTrigger),
    onClick: (event: unknown) => {
      childOnClick?.(event);
      context.toggle();
    },
    "aria-haspopup": "dialog",
    "aria-expanded": context.open,
    "aria-controls": context.open ? context.contentId : undefined,
  });
}

const originFor = (side: Side, align: Align) => {
  if (side === "left" || side === "right") {
    return `${align === "end" ? "bottom" : "top"} ${side === "right" ? "left" : "right"}`;
  }
  return `${side === "bottom" ? "top" : "bottom"} ${align === "end" ? "right" : "left"}`;
};

function clipHidden(side: Side, align: Align, radius: number) {
  if (side === "left" || side === "right") {
    const top = align === "end" ? "92%" : "0%";
    const bottom = align === "end" ? "0%" : "92%";
    const right = side === "right" ? "92%" : "0%";
    const left = side === "right" ? "0%" : "92%";
    return `inset(${top} ${right} ${bottom} ${left} round ${radius}px)`;
  }
  const top = side === "bottom" ? "0%" : "92%";
  const bottom = side === "bottom" ? "92%" : "0%";
  const right = align === "end" ? "0%" : "92%";
  const left = align === "end" ? "92%" : "0%";
  return `inset(${top} ${right} ${bottom} ${left} round ${radius}px)`;
}

const clipShown = (radius: number) => `inset(0% 0% 0% 0% round ${radius}px)`;
const MORPH_CLIP_TRANSITION = { duration: 0.32, ease: EASE_OUT } as const;
const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(Math.max(value, minimum), maximum);

export interface MorphPopoverContentProps {
  children: ReactNode;
  side?: Side;
  align?: Align;
  sideOffset?: number;
  radius?: number;
  ariaLabel?: string;
  className?: string;
}

export function MorphPopoverContent({
  children,
  side = "bottom",
  align = "end",
  sideOffset = 8,
  radius = 16,
  ariaLabel,
  className,
}: MorphPopoverContentProps) {
  const context = useMorphContext("MorphPopoverContent");
  const reduce = useReducedMotion() ?? false;
  const [portalReady, setPortalReady] = useState(false);
  const layout = usePopoverPortalPosition(
    context.triggerRef,
    context.contentRef,
    portalReady && context.open,
  );

  useEffect(() => setPortalReady(true), []);
  const idealLeft = layout
    ? side === "right"
      ? layout.trigger.left + layout.trigger.width + sideOffset
      : side === "left"
        ? layout.trigger.left - layout.content.width - sideOffset
        : align === "end"
          ? layout.trigger.left + layout.trigger.width - layout.content.width
          : layout.trigger.left
    : 0;
  const idealTop = layout
    ? side === "bottom"
      ? layout.trigger.top + layout.trigger.height + sideOffset
      : side === "top"
        ? layout.trigger.top - layout.content.height - sideOffset
        : align === "end"
          ? layout.trigger.top + layout.trigger.height - layout.content.height
          : layout.trigger.top
    : 0;
  const left = layout
    ? clamp(
        idealLeft,
        VIEWPORT_PADDING,
        Math.max(VIEWPORT_PADDING, layout.viewport.width - layout.content.width - VIEWPORT_PADDING),
      )
    : idealLeft;
  const top = layout
    ? clamp(
        idealTop,
        VIEWPORT_PADDING,
        Math.max(
          VIEWPORT_PADDING,
          layout.viewport.height - layout.content.height - VIEWPORT_PADDING,
        ),
      )
    : idealTop;
  const wrap = {
    hidden: { opacity: 0, scale: 0.96, transition: SPRING_PANEL },
    show: { opacity: 1, scale: 1, transition: SPRING_PANEL },
  };
  const clip = {
    hidden: {
      clipPath: clipHidden(side, align, radius),
      transition: MORPH_CLIP_TRANSITION,
    },
    show: {
      clipPath: clipShown(radius),
      transition: MORPH_CLIP_TRANSITION,
    },
  };

  if (!portalReady) return null;

  return createPortal(
    <AnimatePresence>
      {context.open ? (
        <motion.div
          data-morph-popover-portal=""
          variants={wrap}
          initial={reduce ? { opacity: 0 } : "hidden"}
          animate={reduce ? { opacity: 1 } : "show"}
          exit={reduce ? { opacity: 0 } : "hidden"}
          {...(reduce ? { transition: { duration: 0.12 } } : {})}
          style={{
            left,
            top,
            visibility: layout ? "visible" : "hidden",
            transformOrigin: originFor(side, align),
          }}
          className="fixed z-[9999] [filter:drop-shadow(0_10px_18px_rgba(0,0,0,0.14))]"
        >
          <motion.div
            ref={context.contentRef}
            id={context.contentId}
            role="dialog"
            data-side={side}
            {...(ariaLabel
              ? { "aria-label": ariaLabel }
              : { "aria-labelledby": context.triggerId })}
            variants={clip}
            style={{ borderRadius: radius }}
            className={cn("overflow-hidden border border-border bg-background", className)}
          >
            {children}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
