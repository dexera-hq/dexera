// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import type { HTMLAttributes } from "react";
import { Button, type ButtonProps } from "@/components/arc/button/button";
import { ScrollArea } from "@/components/arc/scroll-area/scroll-area";
import { cx } from "../lib/collapse";
import styles from "./suggestion.module.css";

export interface SuggestionsProps extends HTMLAttributes<HTMLDivElement> {
  /** "wrap" lets the pills flow onto more lines; "scroll" keeps one line that scrolls sideways with Arc's edge fades and no scrollbar. Defaults to "wrap". */
  layout?: "wrap" | "scroll";
  /** Accessible name for the group. Defaults to "Suggestions". */
  label?: string;
}

export function Suggestions({
  layout = "wrap",
  label = "Suggestions",
  className,
  children,
  ...props
}: SuggestionsProps) {
  if (layout === "scroll") {
    return (
      <ScrollArea
        orientation="horizontal"
        scrollbars="none"
        label={label}
        className={cx(styles.scroller, className)}
        {...props}
      >
        <div className={styles.row}>{children}</div>
      </ScrollArea>
    );
  }
  return (
    <div role="group" aria-label={label} className={cx(styles.wrap, className)} {...props}>
      {children}
    </div>
  );
}

export interface SuggestionProps extends Omit<ButtonProps, "onClick"> {
  suggestion: string;
  onClick?: (suggestion: string) => void;
}

/** A prompt the person can send with one press. Shows `children` when given, otherwise the suggestion. */
export function Suggestion({
  suggestion,
  onClick,
  variant = "secondary",
  size = "sm",
  className,
  children,
  ...props
}: SuggestionProps) {
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={cx(styles.suggestion, className)}
      onClick={() => onClick?.(suggestion)}
      {...props}
    >
      {children ?? suggestion}
    </Button>
  );
}
