// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import { ArrowDown01Icon, Brain03Icon } from "@hugeicons/core-free-icons";
import {
  type ButtonHTMLAttributes,
  createContext,
  type HTMLAttributes,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import { CollapsePanel, cx, Glyph } from "../lib/collapse";
import shared from "../lib/collapse.module.css";
import { useControllableState } from "../lib/use-controllable-state";
import styles from "./reasoning.module.css";

type ReasoningContextValue = {
  isStreaming: boolean;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  /** Opens or closes on the person's request; this cancels the automatic close. */
  toggle: () => void;
  /** Thinking time in seconds, once known. */
  duration: number | undefined;
  contentId: string;
};

const ReasoningContext = createContext<ReasoningContextValue | null>(null);

export function useReasoning() {
  const context = useContext(ReasoningContext);
  if (!context) throw new Error("Reasoning components must be used within Reasoning");
  return context;
}

export interface ReasoningProps extends HTMLAttributes<HTMLDivElement> {
  /** True while reasoning text is still arriving. */
  isStreaming?: boolean;
  open?: boolean;
  /** Defaults to `isStreaming` on the first render, so a finished reply mounts closed. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Thinking time in seconds. Overrides the measured time, for example when replaying history. */
  duration?: number;
}

const AUTO_CLOSE_DELAY = 1000;
const MS_IN_S = 1000;

/**
 * A disclosure for a model's reasoning. It opens when streaming starts, measures how long the thinking took,
 * and closes once about a second after streaming ends, unless the person opened or closed it themselves.
 */
export function Reasoning({
  isStreaming = false,
  open,
  defaultOpen,
  onOpenChange,
  duration: durationProp,
  className,
  children,
  ...props
}: ReasoningProps) {
  const [isOpen, setIsOpen] = useControllableState({
    prop: open,
    defaultProp: defaultOpen ?? isStreaming,
    onChange: onOpenChange,
  });
  const [measured, setMeasured] = useState<number | undefined>(undefined);
  const [closePending, setClosePending] = useState(false);
  const startedAt = useRef<number | null>(null);
  const toggled = useRef(false);
  const autoClosed = useRef(false);
  const contentId = useId();

  // Open when streaming starts; measure the duration and arm the automatic close when it ends.
  useEffect(() => {
    if (isStreaming) {
      if (startedAt.current === null) {
        startedAt.current = Date.now();
        setClosePending(false);
        setIsOpen(true);
      }
      return;
    }
    if (startedAt.current === null) return;
    setMeasured((Date.now() - startedAt.current) / MS_IN_S);
    startedAt.current = null;
    if (!toggled.current && !autoClosed.current) setClosePending(true);
  }, [isStreaming, setIsOpen]);

  // A short delay lets the person see the last of the reasoning before it folds away.
  useEffect(() => {
    if (!closePending || isStreaming) return;
    const timer = window.setTimeout(() => {
      setClosePending(false);
      if (toggled.current) return;
      autoClosed.current = true;
      setIsOpen(false);
    }, AUTO_CLOSE_DELAY);
    return () => window.clearTimeout(timer);
  }, [closePending, isStreaming, setIsOpen]);

  const toggle = () => {
    toggled.current = true;
    setIsOpen(!isOpen);
  };

  return (
    <ReasoningContext.Provider
      value={{
        isStreaming,
        isOpen,
        setIsOpen,
        toggle,
        duration: durationProp ?? measured,
        contentId,
      }}
    >
      <div
        className={cx(styles.reasoning, className)}
        data-state={isOpen ? "open" : "closed"}
        {...props}
      >
        {children}
      </div>
    </ReasoningContext.Provider>
  );
}

/** "Thinking" while streaming, then the measured time in sentence case. */
export function defaultThinkingMessage(isStreaming: boolean, duration?: number): string {
  if (isStreaming) return "Thinking";
  if (duration === undefined || duration < 1) return "Thought for a few seconds";
  const seconds = Math.round(duration);
  return seconds === 1 ? "Thought for 1 second" : `Thought for ${seconds} seconds`;
}

export interface ReasoningTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Replaces the default status line. Return one short line of text. */
  getThinkingMessage?: (isStreaming: boolean, duration?: number) => string;
}

export function ReasoningTrigger({
  className,
  children,
  getThinkingMessage = defaultThinkingMessage,
  onClick,
  ...props
}: ReasoningTriggerProps) {
  const { isStreaming, isOpen, toggle, duration, contentId } = useReasoning();
  return (
    <button
      type="button"
      className={cx(shared.trigger, className)}
      {...props}
      aria-expanded={isOpen}
      aria-controls={isOpen ? contentId : undefined}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) toggle();
      }}
    >
      {children ?? (
        <>
          <Glyph icon={Brain03Icon} />
          <TextShimmer active={isStreaming} duration={1.4}>
            {getThinkingMessage(isStreaming, duration)}
          </TextShimmer>
          <Glyph icon={ArrowDown01Icon} className={shared.chevron} />
        </>
      )}
    </button>
  );
}

export interface ReasoningContentProps extends Omit<HTMLAttributes<HTMLDivElement>, "children"> {
  /** Plain reasoning text. Line breaks are kept; nothing is parsed as markup. */
  children: string;
}

export function ReasoningContent({ className, children, ...props }: ReasoningContentProps) {
  const { isOpen, contentId } = useReasoning();
  return (
    <CollapsePanel open={isOpen} id={contentId}>
      <div className={cx(styles.content, className)} {...props}>
        <p className={styles.text}>{children}</p>
      </div>
    </CollapsePanel>
  );
}
