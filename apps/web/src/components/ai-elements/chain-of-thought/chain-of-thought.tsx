// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import { Alert02Icon, ArrowDown01Icon, BrainIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import {
  type ButtonHTMLAttributes,
  createContext,
  type HTMLAttributes,
  type ReactNode,
  useContext,
  useId,
} from "react";
import { Badge, type BadgeProps } from "@/components/arc/badge/badge";
import { TextShimmer } from "@/components/arc/text-shimmer/text-shimmer";
import { CollapsePanel, cx, Glyph } from "../lib/collapse";
import shared from "../lib/collapse.module.css";
import { useControllableState } from "../lib/use-controllable-state";
import styles from "./chain-of-thought.module.css";

type ChainOfThoughtContextValue = {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  contentId: string;
};

const ChainOfThoughtContext = createContext<ChainOfThoughtContextValue | null>(null);

function useChainOfThought() {
  const context = useContext(ChainOfThoughtContext);
  if (!context) throw new Error("ChainOfThought components must be used within ChainOfThought");
  return context;
}

export interface ChainOfThoughtProps extends HTMLAttributes<HTMLDivElement> {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** A collapsible list of the steps an agent took, such as searches and reads. */
export function ChainOfThought({
  open,
  defaultOpen = false,
  onOpenChange,
  className,
  children,
  ...props
}: ChainOfThoughtProps) {
  const [isOpen, setIsOpen] = useControllableState({
    prop: open,
    defaultProp: defaultOpen,
    onChange: onOpenChange,
  });
  const contentId = useId();
  return (
    <ChainOfThoughtContext.Provider value={{ isOpen, setIsOpen, contentId }}>
      <div
        className={cx(styles.chain, className)}
        data-state={isOpen ? "open" : "closed"}
        {...props}
      >
        {children}
      </div>
    </ChainOfThoughtContext.Provider>
  );
}

export interface ChainOfThoughtHeaderProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Leading icon; a brain by default. */
  icon?: IconSvgElement;
}

export function ChainOfThoughtHeader({
  icon = BrainIcon,
  className,
  children,
  onClick,
  ...props
}: ChainOfThoughtHeaderProps) {
  const { isOpen, setIsOpen, contentId } = useChainOfThought();
  return (
    <button
      type="button"
      className={cx(shared.trigger, styles.header, className)}
      {...props}
      aria-expanded={isOpen}
      aria-controls={isOpen ? contentId : undefined}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) setIsOpen(!isOpen);
      }}
    >
      <Glyph icon={icon} />
      <span className={styles.headerLabel}>{children ?? "Chain of thought"}</span>
      <Glyph icon={ArrowDown01Icon} className={shared.chevron} />
    </button>
  );
}

export type ChainOfThoughtContentProps = HTMLAttributes<HTMLOListElement>;

/** The steps, as an ordered list. Children should be `ChainOfThoughtStep`s. */
export function ChainOfThoughtContent({
  className,
  children,
  ...props
}: ChainOfThoughtContentProps) {
  const { isOpen, contentId } = useChainOfThought();
  return (
    <CollapsePanel open={isOpen} id={contentId}>
      <ol className={cx(styles.steps, className)} {...props}>
        {children}
      </ol>
    </CollapsePanel>
  );
}

export type ChainOfThoughtStepStatus = "pending" | "active" | "complete" | "failed";

export interface ChainOfThoughtStepProps extends HTMLAttributes<HTMLLIElement> {
  /** Shown while the step is pending or active. Complete and failed steps show a check or an alert. */
  icon?: IconSvgElement;
  label: ReactNode;
  description?: ReactNode;
  status?: ChainOfThoughtStepStatus;
}

const STATUS_TEXT: Record<ChainOfThoughtStepStatus, string> = {
  pending: "Pending",
  active: "In progress",
  complete: "Done",
  failed: "Failed",
};

function StepMarker({ icon, status }: { icon?: IconSvgElement; status: ChainOfThoughtStepStatus }) {
  if (status === "complete") return <Glyph icon={Tick02Icon} />;
  if (status === "failed") return <Glyph icon={Alert02Icon} />;
  if (icon) return <Glyph icon={icon} />;
  return <span className={styles.dot} aria-hidden="true" />;
}

export function ChainOfThoughtStep({
  icon,
  label,
  description,
  status = "complete",
  className,
  children,
  ...props
}: ChainOfThoughtStepProps) {
  return (
    <li
      className={cx(styles.step, className)}
      data-status={status}
      aria-current={status === "active" ? "step" : undefined}
      {...props}
    >
      <span className={styles.rail}>
        <span className={styles.marker}>
          <StepMarker icon={icon} status={status} />
        </span>
      </span>
      <div className={styles.body}>
        <div className={styles.label}>
          {status === "active" && typeof label === "string" ? (
            <TextShimmer>{label}</TextShimmer>
          ) : (
            label
          )}
          <span className={shared.srOnly}>, {STATUS_TEXT[status]}</span>
        </div>
        {description ? <div className={styles.description}>{description}</div> : null}
        {children}
      </div>
    </li>
  );
}

export type ChainOfThoughtSearchResultsProps = HTMLAttributes<HTMLUListElement>;

export function ChainOfThoughtSearchResults({
  className,
  ...props
}: ChainOfThoughtSearchResultsProps) {
  return <ul className={cx(styles.results, className)} {...props} />;
}

export type ChainOfThoughtSearchResultProps = BadgeProps;

/** One result, such as a domain, as a small pill. */
export function ChainOfThoughtSearchResult({
  className,
  size = "sm",
  ...props
}: ChainOfThoughtSearchResultProps) {
  return (
    <li className={styles.result}>
      <Badge size={size} className={cx(styles.resultBadge, className)} {...props} />
    </li>
  );
}
