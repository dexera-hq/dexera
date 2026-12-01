"use client";

import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/arc/button/button";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import styles from "./dock.module.css";

type Glyph = ComponentProps<typeof Icon>["icon"];

/** What can be done at a step: round buttons under the card, each named by its tooltip. */
export function Dock({ children }: { children: ReactNode }) {
  return <div className={styles.dock}>{children}</div>;
}

export function Action({
  label,
  icon,
  main = false,
  disabled = false,
  onPress,
}: {
  label: string;
  icon: Glyph;
  /** The step's one way on. */
  main?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <Tooltip content={label}>
      <Button
        type="button"
        variant={main ? "primary" : "secondary"}
        className={styles.action}
        aria-label={label}
        disabled={disabled}
        onClick={onPress}
      >
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span
            key={icon === Tick02Icon ? "tick" : "icon"}
            className={styles.glyph}
            initial={{ opacity: 0, ...(!reduced && { scale: 0.6 }) }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, ...(!reduced && { scale: 0.6 }) }}
            transition={motionTokens.spring.snappy}
          >
            <Icon icon={icon} size={20} />
          </motion.span>
        </AnimatePresence>
      </Button>
    </Tooltip>
  );
}

/** Opens another app, in the dock of a step that waits for it. */
export function AppLink({ href, icon, label }: { href: string; icon: Glyph; label: string }) {
  return (
    <a
      href={href}
      className={styles.link}
      aria-label={label}
      {...(href.startsWith("https:") && { target: "_blank", rel: "noreferrer" })}
    >
      <Icon icon={icon} size={20} />
    </a>
  );
}

/** Copies `text()`, and says for a moment whether it could. */
export function useCopy(text: () => string) {
  const [said, setSaid] = useState<"" | "Copied" | "Couldn't copy">("");
  useEffect(() => {
    if (!said) return;
    const timer = window.setTimeout(() => setSaid(""), 2_000);
    return () => window.clearTimeout(timer);
  }, [said]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setSaid("Copied");
    } catch {
      setSaid("Couldn't copy");
    }
  };
  return { said, copied: said === "Copied", copy: () => void copy() };
}

export function CopyAction({ label, state }: { label: string; state: ReturnType<typeof useCopy> }) {
  return (
    <>
      <Action label={label} icon={state.copied ? Tick02Icon : Copy01Icon} onPress={state.copy} />
      <span
        role="status"
        className={styles.said}
        data-failed={state.said !== "Copied" || undefined}
      >
        {state.said}
      </span>
    </>
  );
}
