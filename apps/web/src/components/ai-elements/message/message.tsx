// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import { Alert02Icon, Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import {
  type HTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button, type ButtonProps } from "@/components/arc/button/button";
import { Tooltip, type TooltipProps } from "@/components/arc/tooltip/tooltip";
import { cx, Glyph } from "../lib/collapse";
import shared from "../lib/collapse.module.css";
import styles from "./message.module.css";

export interface MessageActionsProps extends HTMLAttributes<HTMLDivElement> {
  /** Names the group. Defaults to "Message actions". */
  "aria-label"?: string;
}

/** A row of icon actions under a message, such as copy and retry. */
export function MessageActions({
  "aria-label": ariaLabel = "Message actions",
  className,
  ...props
}: MessageActionsProps) {
  return (
    <div role="group" aria-label={ariaLabel} className={cx(styles.actions, className)} {...props} />
  );
}

export interface MessageActionProps extends Omit<ButtonProps, "aria-label"> {
  /** Accessible name, also shown as the tooltip unless `tooltip` is given. */
  label: string;
  /** Tooltip content. Defaults to `label`. */
  tooltip?: ReactNode;
  tooltipSide?: TooltipProps["side"];
  /** The icon. */
  children: ReactNode;
}

/** An icon button with a tooltip; its accessible name is `label`. */
export function MessageAction({
  label,
  tooltip,
  tooltipSide = "top",
  variant = "ghost",
  size = "sm",
  className,
  children,
  ...props
}: MessageActionProps) {
  return (
    <Tooltip content={tooltip ?? label} side={tooltipSide}>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={cx(styles.action, className)}
        aria-label={label}
        {...props}
      >
        {children}
      </Button>
    </Tooltip>
  );
}

export type CopyState = "idle" | "copied" | "failed";

/** Copies text to the clipboard and reports the result for `timeout` ms before returning to idle. */
export function useCopy(timeout = 2000) {
  const [state, setState] = useState<CopyState>("idle");
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    setState("idle");
  }, []);
  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      window.clearTimeout(timer.current);
      let ok = false;
      try {
        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        ok = false;
      }
      setState(ok ? "copied" : "failed");
      timer.current = window.setTimeout(() => setState("idle"), timeout);
      return ok;
    },
    [timeout],
  );
  return { state, copied: state === "copied", copy, reset };
}

/* Distinct components give the Arc button a new label key, so it crossfades between the glyphs. */
function CopyGlyph() {
  return <Glyph icon={Copy01Icon} />;
}
CopyGlyph.displayName = "CopyGlyph";
function CopiedGlyph() {
  return <Glyph icon={Tick02Icon} />;
}
CopiedGlyph.displayName = "CopiedGlyph";
function CopyFailedGlyph() {
  return <Glyph icon={Alert02Icon} />;
}
CopyFailedGlyph.displayName = "CopyFailedGlyph";

export interface CopyActionProps
  extends Omit<MessageActionProps, "label" | "children" | "onClick" | "onCopy" | "tooltip"> {
  /** The text to copy, or a function that returns it at the time of the press. */
  text: string | (() => string);
  /** Defaults to "Copy". */
  label?: string;
  /** Defaults to "Copied". */
  copiedLabel?: string;
  /** Defaults to "Could not copy". */
  failedLabel?: string;
  /** How long the result shows, in ms. Defaults to 2000. */
  timeout?: number;
  onCopy?: (text: string) => void;
  onCopyError?: () => void;
}

/** A message action that copies text and briefly shows a check, announcing the result politely. */
export function CopyAction({
  text,
  label = "Copy",
  copiedLabel = "Copied",
  failedLabel = "Could not copy",
  timeout = 2000,
  onCopy,
  onCopyError,
  ...props
}: CopyActionProps) {
  const { state, copy } = useCopy(timeout);
  const result = state === "copied" ? copiedLabel : state === "failed" ? failedLabel : "";
  return (
    <>
      <MessageAction
        label={label}
        tooltip={result || label}
        data-copy-state={state}
        {...props}
        onClick={async () => {
          const value = typeof text === "function" ? text() : text;
          if (await copy(value)) onCopy?.(value);
          else onCopyError?.();
        }}
      >
        {state === "copied" ? (
          <CopiedGlyph />
        ) : state === "failed" ? (
          <CopyFailedGlyph />
        ) : (
          <CopyGlyph />
        )}
      </MessageAction>
      <span role="status" className={shared.srOnly}>
        {result}
      </span>
    </>
  );
}
