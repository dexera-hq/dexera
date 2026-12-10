// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import { ArrowDown02Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  createContext,
  type HTMLAttributes,
  type ReactNode,
  type UIEvent,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button, type ButtonProps } from "@/components/arc/button/button";
import { EmptyState } from "@/components/arc/empty-state/empty-state";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { ScrollArea } from "@/components/arc/scroll-area/scroll-area";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { cx, Glyph } from "../lib/collapse";
import styles from "./conversation.module.css";

type ConversationContextValue = {
  /** True at the bottom, within the threshold, or while following new content there. */
  isAtBottom: boolean;
  /** Scrolls to the newest content and resumes following it. Smooth unless motion is reduced. */
  scrollToBottom: (behavior?: "smooth" | "instant") => void;
  /** Moves keyboard focus to the scrolling log. */
  focusLog: () => void;
  setContent: (element: HTMLElement | null) => void;
  dock: HTMLDivElement | null;
};

const ConversationContext = createContext<ConversationContextValue | null>(null);

/** Scroll state of the surrounding `Conversation`, in place of `useStickToBottomContext`. */
export function useConversation() {
  const context = useContext(ConversationContext);
  if (!context) throw new Error("Conversation components must be used within Conversation");
  return context;
}

export interface ConversationProps extends HTMLAttributes<HTMLDivElement> {
  /** Names the log. Defaults to "Conversation". */
  "aria-label"?: string;
  /** Distance from the bottom, in px, that still counts as at the bottom. Defaults to 48. */
  threshold?: number;
  /** Length of the scroll area's edge fades in px; 0 turns them off. */
  fade?: number;
  viewportClassName?: string;
}

/**
 * A scrolling message log that follows new content to the bottom while it streams, and stops following
 * as soon as the person scrolls up. `className`, `style` and other attributes go to the outer box; the
 * `role="log"` element carries `aria-label`, `aria-labelledby` and `aria-live`.
 */
export function Conversation({
  "aria-label": ariaLabel = "Conversation",
  "aria-labelledby": ariaLabelledBy,
  "aria-live": ariaLive,
  threshold = 48,
  fade,
  viewportClassName,
  className,
  onScroll,
  children,
  ...props
}: ConversationProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const reduced = useReducedMotion() ?? false;
  /** Whether new content should pull the view down. */
  const following = useRef(true);
  const lastTop = useRef(0);
  /** The gap below the view when last measured, by a scroll or a layout change. */
  const lastGap = useRef(0);
  const settledOnce = useRef(false);

  const gap = useCallback(() => {
    const element = viewport.current;
    return element ? element.scrollHeight - element.scrollTop - element.clientHeight : 0;
  }, []);

  const sync = useCallback(() => {
    setIsAtBottom(gap() <= threshold || following.current);
  }, [gap, threshold]);

  const scrollToBottom = useCallback(
    (behavior: "smooth" | "instant" = "smooth") => {
      const element = viewport.current;
      if (!element) return;
      following.current = true;
      setIsAtBottom(true);
      element.scrollTo({
        top: element.scrollHeight,
        behavior: reduced || behavior === "instant" ? "auto" : "smooth",
      });
    },
    [reduced],
  );

  const focusLog = useCallback(() => viewport.current?.focus({ preventScroll: true }), []);

  const handleScroll = (event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const top = element.scrollTop;
    const distance = gap();
    // Moving up and away from the bottom means the person is reading back; stop following.
    if (top < lastTop.current - 1 && distance > threshold) following.current = false;
    // Coming down into the threshold resumes following. A scroll that is not moving down does not, even
    // at the end: a wheel turn up glides through the threshold first, and a trackpad steps up by a pixel
    // or less. Content that shrinks under the view is a layout change, which the observer below handles.
    else if (top > lastTop.current && distance <= threshold) following.current = true;
    lastTop.current = top;
    lastGap.current = distance;
    sync();
    onScroll?.(event);
  };

  // A wheel turn upward stops following at once, before an incoming chunk can pull the view back down.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const wheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && element.scrollHeight > element.clientHeight) {
        following.current = false;
      }
    };
    element.addEventListener("wheel", wheel, { passive: true });
    return () => element.removeEventListener("wheel", wheel);
  }, []);

  // Start at the newest message.
  useLayoutEffect(() => {
    const element = viewport.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, []);

  // Follow growth of the content (streaming text, new messages) and of the viewport (a resized panel).
  useEffect(() => {
    const element = viewport.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const distance = gap();
      // A layout change that brings the end into the threshold (a taller panel, collapsed content)
      // resumes following. Growth below the view, such as a streamed chunk, only widens the gap.
      if (distance <= threshold && distance < lastGap.current) following.current = true;
      lastGap.current = distance;
      if (following.current) {
        if (distance > 0) {
          // Small steps jump so streaming text stays pinned; a large jump glides, except on the first layout.
          const glide = !reduced && settledOnce.current && distance > element.clientHeight / 2;
          element.scrollTo({ top: element.scrollHeight, behavior: glide ? "smooth" : "auto" });
        }
      }
      settledOnce.current = true;
      sync();
    });
    observer.observe(element);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [content, gap, reduced, sync, threshold]);

  return (
    <ConversationContext.Provider
      value={{ isAtBottom, scrollToBottom, focusLog, setContent, dock }}
    >
      <div className={cx(styles.conversation, className)} {...props}>
        <ScrollArea
          role="log"
          aria-label={ariaLabelledBy ? undefined : ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-live={ariaLive}
          className={styles.scroll}
          viewportRef={viewport}
          viewportClassName={viewportClassName}
          fade={fade}
          onScroll={handleScroll}
        >
          {children}
        </ScrollArea>
        <div ref={setDock} className={styles.dock} />
      </div>
    </ConversationContext.Provider>
  );
}

export type ConversationContentProps = HTMLAttributes<HTMLDivElement>;

/** The messages. Its size changes drive the follow behavior. */
export function ConversationContent({ className, ...props }: ConversationContentProps) {
  const { setContent } = useConversation();
  return <div ref={setContent} className={cx(styles.content, className)} {...props} />;
}

export interface ConversationEmptyStateProps {
  title?: string;
  description?: string;
  icon?: ReactNode;
  /** Shown below the text, such as suggestions. */
  children?: ReactNode;
  className?: string;
}

/** Arc's empty state, centered in the log. */
export function ConversationEmptyState({
  title = "No messages yet",
  description = "Ask a question to start the conversation.",
  icon,
  children,
  className,
}: ConversationEmptyStateProps) {
  return (
    <div className={cx(styles.empty, className)}>
      <EmptyState title={title} description={description} icon={icon} action={children} />
    </div>
  );
}

export interface ConversationScrollButtonProps extends ButtonProps {
  /** Accessible name and tooltip. Defaults to "Scroll to latest". */
  label?: string;
}

/** A round button that returns to the newest message. It shows only while the log is scrolled up. */
export function ConversationScrollButton({
  label = "Scroll to latest",
  variant = "secondary",
  size = "sm",
  className,
  children,
  onClick,
  ...props
}: ConversationScrollButtonProps) {
  const { isAtBottom, scrollToBottom, focusLog, dock } = useConversation();
  const reduced = useReducedMotion() ?? false;
  if (!dock) return null;
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 };
  return createPortal(
    <AnimatePresence>
      {isAtBottom ? null : (
        <motion.div
          key="scroll-to-latest"
          className={styles.dockItem}
          initial={hidden}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{
            ...hidden,
            transition: { duration: motionTokens.duration.fast, ease: [...motionTokens.ease.exit] },
          }}
          transition={
            reduced ? { duration: motionTokens.duration.instant } : motionTokens.spring.snappy
          }
        >
          <Tooltip content={label}>
            <Button
              type="button"
              variant={variant}
              size={size}
              className={cx(styles.scrollButton, className)}
              aria-label={label}
              {...props}
              onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented) return;
                scrollToBottom();
                // The button leaves once the log is at the bottom; keyboard focus moves to the log instead of the page.
                if (event.detail === 0) focusLog();
              }}
            >
              {children ?? <Glyph icon={ArrowDown02Icon} />}
            </Button>
          </Tooltip>
        </motion.div>
      )}
    </AnimatePresence>,
    dock,
  );
}
