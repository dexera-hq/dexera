// Ported from Rare UI (https://rareui.com), github.com/swamimalode07/rare-ui.
// Copyright (c) 2026 Swami Malode. MIT + Commons Clause License Condition v1.0 + Attribution.
"use client";

import { getSvgPath } from "figma-squircle";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  type ComponentProps,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { type ExternalToast, Toaster as Sonner, toast as sonner, type ToasterProps } from "sonner";
import styles from "./toast.module.css";

export type ToastType = "default" | "success" | "error" | "warning" | "info" | "loading";

export type ToastAction = {
  label: string;
  onClick: () => void;
};

// Sonner's own styling options don't reach a custom toast, so they're left out.
type SonnerStyling =
  | "icon"
  | "richColors"
  | "invert"
  | "closeButton"
  | "unstyled"
  | "classNames"
  | "descriptionClassName"
  | "cancel"
  | "cancelButtonStyle"
  | "actionButtonStyle";

export type ToastOptions = Omit<ExternalToast, SonnerStyling | "description" | "action"> & {
  description?: ReactNode;
  action?: ToastAction;
  /** Dexera: shown in the tile instead of the type's glyph, such as a market's logo. */
  icon?: ReactNode;
};

// Dexera: corners stop at 10px (`--radius-panel`), and the tile takes `--radius-small`. The
// squircle path is computed here, so these mirror the tokens.
const PADDING = 8;
const TILE = 32;
const TILE_RADIUS = 6;
const CARD_RADIUS = 10;

const squircle = (width: number, height: number, radius: number) =>
  getSvgPath({ width, height, cornerRadius: radius, cornerSmoothing: 1 });

const TILE_CLIP = `path('${squircle(TILE, TILE, TILE_RADIUS)}')`;

const POP = { type: "spring", stiffness: 520, damping: 30 } as const;
// Critically damped, so the tile eases in without the glyph's bounce.
const SETTLE = { type: "spring", stiffness: 320, damping: 36 } as const;
const DRAW = { duration: 0.3, delay: 0.1, ease: "easeOut" } as const;
// Sonner's enter slide is 400ms, so the icon waits for most of it before popping in.
const ARRIVAL = 0.32;
const INSTANT = { duration: 0 } as const;
// A result waits for the spinner to leave, then the tile gives one small bump.
const LEAVE = { duration: 0.14, ease: "easeIn" } as const;
const BUMP = {
  duration: 0.4,
  delay: LEAVE.duration,
  ease: "easeOut" as const,
  times: [0, 0.4, 1],
};

function Glyph({ type, reduced, delay }: { type: ToastType; reduced: boolean; delay: number }) {
  const stroke = {
    initial: reduced ? false : { pathLength: 0 },
    animate: { pathLength: 1 },
    transition: reduced ? INSTANT : { ...DRAW, delay: DRAW.delay + delay },
  } as const;

  if (type === "loading") {
    return (
      <svg
        viewBox="0 0 24 24"
        className={`${styles.glyph} ${styles.spin}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.75}
        strokeLinecap="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="8" strokeOpacity={0.25} />
        <path d="M12 4a8 8 0 0 1 8 8" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      className={styles.glyph}
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {type === "success" && <motion.path d="M6 12.5l4 4 8-9" {...stroke} />}
      {type === "error" && (
        <>
          <motion.path d="M7.5 7.5l9 9" {...stroke} />
          <motion.path d="M16.5 7.5l-9 9" {...stroke} />
        </>
      )}
      {type === "warning" && (
        <>
          <motion.path d="M12 6v7" {...stroke} />
          <circle cx="12" cy="18" r="1.6" fill="currentColor" stroke="none" />
        </>
      )}
      {type === "info" && (
        <>
          <circle cx="12" cy="6.25" r="1.6" fill="currentColor" stroke="none" />
          <motion.path d="M12 11v7" {...stroke} />
        </>
      )}
    </svg>
  );
}

function ToastIcon({ type, icon }: { type: Exclude<ToastType, "default">; icon?: ReactNode }) {
  const reduced = useReducedMotion() ?? false;
  // Only the first icon waits for the toast to land; a later swap animates right away.
  const [arrivingType] = useState(type);
  const settled = type !== arrivingType;
  const delay = settled ? 0 : ARRIVAL;

  return (
    <motion.span
      aria-hidden="true"
      data-slot="toast-icon"
      data-tone={icon ? "custom" : type}
      initial={reduced ? false : { scale: 0.85, opacity: 0 }}
      animate={{ scale: settled ? [1, 1.08, 1] : 1, opacity: 1 }}
      transition={
        reduced ? INSTANT : settled ? { scale: BUMP } : { ...SETTLE, delay: ARRIVAL - 0.08 }
      }
      style={{ width: TILE, height: TILE, clipPath: TILE_CLIP }}
      className={styles.tile}
    >
      <AnimatePresence initial={!reduced} mode="wait">
        <motion.span
          key={icon ? "custom" : type}
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.5, opacity: 0, transition: reduced ? INSTANT : LEAVE }}
          transition={reduced ? INSTANT : { ...POP, delay }}
          className={styles.tileGlyph}
        >
          {icon ?? <Glyph type={type} reduced={reduced} delay={delay} />}
        </motion.span>
      </AnimatePresence>
    </motion.span>
  );
}

// Offset size, not getBoundingClientRect: sonner scales stacked toasts and that would skew the path.
function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setSize({ width: el.offsetWidth, height: el.offsetHeight }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return [ref, size] as const;
}

type ToastCardProps = Omit<ComponentProps<"div">, "title"> & {
  toastId: string | number;
  type: ToastType;
  title: ReactNode;
  description?: ReactNode;
  action?: ToastAction;
  icon?: ReactNode;
  dismissible?: boolean;
};

export function ToastCard({
  toastId,
  type,
  title,
  description,
  action,
  icon,
  dismissible = true,
  className,
  ...props
}: ToastCardProps) {
  const [cardRef, { width, height }] = useBoxSize<HTMLDivElement>();
  const outline = width > 0 ? squircle(width, height, CARD_RADIUS) : null;

  return (
    <div
      data-slot="toast"
      data-type={type}
      {...props}
      className={`${styles.root} ${className ?? ""}`}
    >
      {/* Dexera: a box-shadow on an unclipped layer behind the card, so the shadow is a token. */}
      <span className={styles.shadow} aria-hidden="true" />
      <div
        ref={cardRef}
        style={{ padding: PADDING, clipPath: outline ? `path('${outline}')` : undefined }}
        className={styles.card}
      >
        {outline && (
          <svg aria-hidden="true" width={width} height={height} className={styles.hairline}>
            {/* Half the stroke is clipped away, leaving a 1px inner hairline. */}
            <path d={outline} fill="none" strokeWidth={2} />
          </svg>
        )}
        {/* Sonner squeezes back toasts to the front one's height, so their content hides. */}
        <div className={styles.content}>
          {(type !== "default" || icon) && (
            <ToastIcon type={type === "default" ? "info" : type} icon={icon} />
          )}
          <div className={styles.copy} data-plain={type === "default" && !icon ? "" : undefined}>
            <p data-slot="toast-title" className={styles.title}>
              {title}
            </p>
            {description && (
              <p data-slot="toast-description" className={styles.description}>
                {description}
              </p>
            )}
          </div>
          {action && (
            <button
              type="button"
              data-slot="toast-action"
              onClick={() => {
                action.onClick();
                sonner.dismiss(toastId);
              }}
              className={styles.action}
            >
              {action.label}
            </button>
          )}
        </div>
      </div>
      {dismissible && (
        <button
          type="button"
          aria-label="Dismiss"
          data-slot="toast-close"
          onClick={() => sonner.dismiss(toastId)}
          // Sits on the corner, outside the clipped card, so it never pushes the content around.
          className={styles.close}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={3}
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M7 7l10 10M17 7L7 17" />
          </svg>
        </button>
      )}
    </div>
  );
}

function show(
  type: ToastType,
  title: ReactNode,
  { description, action, icon, ...options }: ToastOptions = {},
) {
  return sonner.custom(
    (id) => (
      <ToastCard
        toastId={id}
        type={type}
        title={title}
        description={description}
        action={action}
        icon={icon}
        dismissible={options.dismissible}
      />
    ),
    // Loading stays up until it is updated or dismissed.
    type === "loading"
      ? { ...options, duration: options.duration ?? Number.POSITIVE_INFINITY }
      : options,
  );
}

const variant = (type: ToastType) => (title: ReactNode, options?: ToastOptions) =>
  show(type, title, options);

export const toast = Object.assign(variant("default"), {
  success: variant("success"),
  error: variant("error"),
  warning: variant("warning"),
  info: variant("info"),
  loading: variant("loading"),
  dismiss: sonner.dismiss,
});

const subscribe = () => () => {};

export type RareToasterProps = Omit<
  ToasterProps,
  "theme" | "richColors" | "invert" | "closeButton" | "icons"
>;

export function Toaster({
  position = "bottom-right",
  gap = 10,
  toastOptions,
  ...props
}: RareToasterProps) {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  if (!mounted) return null;

  // Portaled so a z-index or transform on an ancestor can't trap or clip the stack.
  return createPortal(
    <Sonner
      position={position}
      gap={gap}
      {...props}
      toastOptions={{
        unstyled: true,
        ...toastOptions,
        classNames: {
          ...toastOptions?.classNames,
          toast: `${styles.item} ${toastOptions?.classNames?.toast ?? ""}`,
        },
      }}
    />,
    document.body,
  );
}

export default Toaster;
