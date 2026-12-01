"use client";

import type { IconSvgElement } from "@hugeicons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useId } from "react";
import { Button, type ButtonProps } from "@/components/arc/button/button";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Switch } from "@/components/arc/switch/switch";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import styles from "./settings-list.module.css";

/** Rows that load together, inside a group: one child of it, with the group's hairlines. */
export function SettingsRows({ children }: { children: ReactNode }) {
  return <div className={styles.rows}>{children}</div>;
}

/** A group with nothing in it, as tall as a row. */
export function SettingsEmpty({ children }: { children: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

/** A titled group of settings. Its rows share one bordered surface. */
export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id} className={styles.title}>
        {title}
      </h2>
      <div className={styles.group}>{children}</div>
    </section>
  );
}

/** A round icon button named by its tooltip. */
export function IconAction({
  icon,
  label,
  ...props
}: Omit<ButtonProps, "children" | "size" | "className" | "aria-label"> & {
  icon: IconSvgElement;
  label: string;
}) {
  return (
    <Tooltip content={label}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        {...props}
        className={styles.iconAction}
        aria-label={label}
      >
        <Icon icon={icon} size={18} />
      </Button>
    </Tooltip>
  );
}

type RowText = { label: string; hint?: ReactNode };

function Text({ id, label, hint }: RowText & { id: string }) {
  return (
    <div className={styles.text}>
      <span id={id} className={styles.label}>
        {label}
      </span>
      {hint && (
        <span id={`${id}-hint`} className={styles.hint}>
          {hint}
        </span>
      )}
    </div>
  );
}

/** One setting: what it is on the left, its value or control on the right. */
export function SettingsRow({ children, ...text }: RowText & { children?: ReactNode }) {
  const id = useId();
  return (
    <div className={styles.row} role="group" aria-labelledby={id}>
      <Text id={id} {...text} />
      {children}
    </div>
  );
}

/** An on or off setting that applies at once. */
export function SettingsSwitch({
  checked,
  onChange,
  ...text
}: RowText & { checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <div className={styles.row}>
      <Text id={id} {...text} />
      <Switch
        aria-labelledby={id}
        {...(text.hint ? { "aria-describedby": `${id}-hint` } : {})}
        checked={checked}
        onCheckedChange={onChange}
      />
    </div>
  );
}

/** Rows that come and go: they open and close their height, and keep what they said meanwhile. */
export function SettingsFold({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          key="fold"
          className={styles.fold}
          initial={{ gridTemplateRows: "0fr", opacity: 0 }}
          animate={{ gridTemplateRows: "1fr", opacity: 1 }}
          exit={{ gridTemplateRows: "0fr", opacity: 0 }}
          transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
        >
          <div className={styles.foldInner}>{children}</div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** A control too wide for a row's end, such as a slider. */
export function SettingsBlock({ children }: { children: ReactNode }) {
  return <div className={styles.block}>{children}</div>;
}
