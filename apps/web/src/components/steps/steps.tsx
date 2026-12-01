"use client";

import { ArrowLeft01Icon, ArrowRight01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Dialog, DialogContent } from "@/components/arc/dialog/dialog";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import type { OpenedDialog } from "@/components/form-dialog/form-dialog";
import { Icon } from "@/components/icon/icon";
import { focusOnClose } from "@/lib/focus";
import styles from "./steps.module.css";

/** The steps taken through a dialog: `go` opens one, `back` returns, `end` leaves no way back. */
export function useSteps<T>(first: T) {
  const [path, setPath] = useState<{ steps: T[]; forward: boolean; moves: number }>({
    steps: [first],
    forward: true,
    moves: 0,
  });
  return {
    step: path.steps.at(-1) as T,
    forward: path.forward,
    /** Changes with every step shown, also when the same one is shown again. */
    key: path.moves,
    go: (step: T) =>
      setPath(({ steps, moves }) => ({ steps: [...steps, step], forward: true, moves: moves + 1 })),
    end: (step: T) => setPath(({ moves }) => ({ steps: [step], forward: true, moves: moves + 1 })),
    back:
      path.steps.length > 1
        ? () =>
            setPath(({ steps, moves }) => ({
              steps: steps.slice(0, -1),
              forward: false,
              moves: moves + 1,
            }))
        : undefined,
  };
}

/** A step: one question, or one thing to read. */
export type Step = { title: string; description?: string; body: ReactNode };

/**
 * A dialog that asks one thing at a time. Its steps slide forward and back in place, its height
 * follows, and focus moves into the step that came.
 */
export function StepDialog({
  open,
  onOpenChange,
  returnFocus,
  step,
  stepKey,
  forward,
  onBack,
}: OpenedDialog & {
  step: Step;
  stepKey: number;
  forward: boolean;
  onBack: (() => void) | undefined;
}) {
  const reduced = useReducedMotion();
  const [height, setHeight] = useState<number | "auto">("auto");
  const root = useRef<HTMLDivElement>(null);
  const shift = reduced ? 0 : 36;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={step.title}
        {...(step.description ? { description: step.description } : {})}
        leading={
          onBack && (
            <button type="button" className={styles.back} aria-label="Back" onClick={onBack}>
              <Icon icon={ArrowLeft01Icon} size={18} />
            </button>
          )
        }
        // The layer itself takes focus, so it doesn't open with its close button ringed.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
        }}
        onCloseAutoFocus={(event) => focusOnClose(event, returnFocus.current)}
      >
        <motion.div
          ref={root}
          className={styles.frame}
          initial={false}
          animate={{ height }}
          transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
        >
          <AnimatePresence initial={false} mode="popLayout" custom={forward}>
            <motion.div
              key={stepKey}
              className={styles.page}
              custom={forward}
              variants={{
                enter: (ahead: boolean) => ({ opacity: 0, x: ahead ? shift : -shift }),
                rest: { opacity: 1, x: 0 },
                leave: (ahead: boolean) => ({
                  opacity: 0,
                  x: ahead ? -shift : shift,
                  transition: { duration: reduced ? 0 : motionTokens.duration.exit },
                }),
              }}
              initial="enter"
              animate="rest"
              exit="leave"
              transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            >
              <Body takesFocus={stepKey > 0} onHeight={setHeight}>
                {step.body}
              </Body>
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </DialogContent>
    </Dialog>
  );
}

function Body({
  takesFocus,
  onHeight,
  children,
}: {
  takesFocus: boolean;
  onHeight: (height: number) => void;
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);
  const present = useIsPresent();
  useEffect(() => {
    if (!present || !body.current) return;
    const node = body.current;
    const observer = new ResizeObserver(() => onHeight(node.offsetHeight));
    observer.observe(node);
    return () => observer.disconnect();
  }, [present, onHeight]);
  useEffect(() => {
    if (takesFocus) body.current?.focus({ preventScroll: true });
  }, [takesFocus]);
  // A step on its way out can be neither pressed nor reached.
  return (
    <div
      ref={body}
      className={styles.body}
      tabIndex={-1}
      inert={!present}
      aria-hidden={!present || undefined}
    >
      {children}
    </div>
  );
}

/** Rows that each lead somewhere, on one surface. */
export function Rows({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.rows} role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** A row to press: what it is, what it does, and where things stand now. */
export function RowButton({
  icon,
  picture,
  title,
  detail,
  value,
  tone = "neutral",
  current,
  leads = true,
  ref,
  onClick,
}: {
  icon?: IconSvgElement;
  /** In place of the icon: someone's picture. */
  picture?: ReactNode;
  title: string;
  detail?: ReactNode;
  value?: ReactNode;
  tone?: "neutral" | "danger";
  /** It is what holds now, or what was chosen before coming back. */
  current?: boolean;
  /** Another step follows. */
  leads?: boolean;
  ref?: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={styles.row}
      data-tone={tone}
      aria-current={current || undefined}
      onClick={onClick}
    >
      {picture ?? (icon && <Icon icon={icon} size={20} className={styles.icon} />)}
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        {detail && <span className={styles.detail}>{detail}</span>}
      </span>
      {value && <span className={styles.value}>{value}</span>}
      {current && <Icon icon={Tick02Icon} size={18} className={styles.tick} />}
      {leads && !current && <Icon icon={ArrowRight01Icon} className={styles.chevron} />}
    </button>
  );
}

/** Someone or something a step is about, large, with the mark of what is about to happen. */
export function Hero({
  picture,
  mark,
  tone = "neutral",
  title,
  children,
}: {
  picture: ReactNode;
  mark?: IconSvgElement | undefined;
  tone?: "neutral" | "warning" | "danger" | "success";
  title?: string;
  children?: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <div className={styles.hero}>
      <span className={styles.portrait} data-tone={tone}>
        {picture}
        <AnimatePresence initial={!reduced}>
          {mark && (
            <motion.span
              key={tone}
              className={styles.mark}
              initial={reduced ? false : { scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: reduced ? 1 : 0.4, opacity: 0 }}
              transition={reduced ? { duration: 0 } : { ...motionTokens.spring.morph, delay: 0.12 }}
            >
              <Icon icon={mark} size={14} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      {title && <p className={styles.heroTitle}>{title}</p>}
      {children}
    </div>
  );
}

/** What was written, as it looks in the room. */
export function MessageCard({
  picture,
  name,
  time,
  body,
  gone = false,
}: {
  picture: ReactNode;
  name: string;
  time?: string | undefined;
  body: string;
  gone?: boolean;
}) {
  return (
    <figure className={styles.message} data-gone={gone || undefined}>
      {picture}
      <div className={styles.text}>
        <figcaption className={styles.messageHead}>
          {name}
          {time && <time>{time}</time>}
        </figcaption>
        <p className={styles.messageBody}>{body}</p>
      </div>
    </figure>
  );
}

/** What is gained or lost, a line each. */
export function Points({ items, lost = false }: { items: readonly string[]; lost?: boolean }) {
  return (
    <ul className={styles.points} data-lost={lost || undefined}>
      {items.map((item) => (
        <li key={item}>
          <Icon icon={Tick02Icon} />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
