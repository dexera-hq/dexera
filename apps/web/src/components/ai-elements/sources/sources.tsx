// Adapted from AI Elements (https://elements.ai-sdk.dev), Copyright Vercel, Inc. Apache-2.0.
"use client";

import { ArrowDown01Icon, Book02Icon } from "@hugeicons/core-free-icons";
import {
  type ButtonHTMLAttributes,
  createContext,
  type HTMLAttributes,
  type LiHTMLAttributes,
  type ReactNode,
  useContext,
  useId,
} from "react";
import { CollapsePanel, cx, Glyph } from "../lib/collapse";
import shared from "../lib/collapse.module.css";
import { useControllableState } from "../lib/use-controllable-state";
import styles from "./sources.module.css";

type SourcesContextValue = {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  contentId: string;
};

const SourcesContext = createContext<SourcesContextValue | null>(null);

function useSources() {
  const context = useContext(SourcesContext);
  if (!context) throw new Error("Sources components must be used within Sources");
  return context;
}

export interface SourcesProps extends HTMLAttributes<HTMLDivElement> {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** A collapsed "Used N sources" line that opens into the list of sources. */
export function Sources({
  open,
  defaultOpen = false,
  onOpenChange,
  className,
  children,
  ...props
}: SourcesProps) {
  const [isOpen, setIsOpen] = useControllableState({
    prop: open,
    defaultProp: defaultOpen,
    onChange: onOpenChange,
  });
  const contentId = useId();
  return (
    <SourcesContext.Provider value={{ isOpen, setIsOpen, contentId }}>
      <div
        className={cx(styles.sources, className)}
        data-state={isOpen ? "open" : "closed"}
        {...props}
      >
        {children}
      </div>
    </SourcesContext.Provider>
  );
}

export interface SourcesTriggerProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  count: number;
}

export function SourcesTrigger({
  count,
  className,
  children,
  onClick,
  ...props
}: SourcesTriggerProps) {
  const { isOpen, setIsOpen, contentId } = useSources();
  return (
    <button
      type="button"
      className={cx(shared.trigger, styles.trigger, className)}
      {...props}
      aria-expanded={isOpen}
      aria-controls={isOpen ? contentId : undefined}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) setIsOpen(!isOpen);
      }}
    >
      {children ?? (
        <>
          <span>{count === 1 ? "Used 1 source" : `Used ${count} sources`}</span>
          <Glyph icon={ArrowDown01Icon} className={shared.chevron} />
        </>
      )}
    </button>
  );
}

export type SourcesContentProps = HTMLAttributes<HTMLUListElement>;

/** The list of sources. Children should be `Source`s. */
export function SourcesContent({ className, ...props }: SourcesContentProps) {
  const { isOpen, contentId } = useSources();
  return (
    <CollapsePanel open={isOpen} id={contentId}>
      <ul className={cx(styles.list, className)} {...props} />
    </CollapsePanel>
  );
}

/** Links only to web addresses and same-site paths, so untrusted data cannot inject a script URL. */
function safeHref(href: string | undefined) {
  if (!href) return undefined;
  return /^(https?:\/\/|\/(?!\/)|#)/i.test(href.trim()) ? href.trim() : undefined;
}

export interface SourceProps extends Omit<LiHTMLAttributes<HTMLLIElement>, "title"> {
  /** Opens in a new tab. Anything other than an http(s) address or a site path renders as plain text. */
  href?: string;
  title: string;
  /** Secondary line, such as the publisher and age. */
  children?: ReactNode;
}

export function Source({ href, title, className, children, ...props }: SourceProps) {
  const link = safeHref(href);
  const body = (
    <>
      <Glyph icon={Book02Icon} className={styles.icon} />
      <span className={styles.text}>
        <span className={styles.title}>{title}</span>
        {children ? <span className={styles.meta}>{children}</span> : null}
      </span>
    </>
  );
  return (
    <li className={cx(styles.source, className)} {...props}>
      {link ? (
        <a className={styles.row} href={link} target="_blank" rel="noopener noreferrer">
          {body}
          <span className={shared.srOnly}> (opens in a new tab)</span>
        </a>
      ) : (
        <span className={styles.row}>{body}</span>
      )}
    </li>
  );
}
