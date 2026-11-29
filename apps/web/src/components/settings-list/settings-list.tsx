"use client";

import { Cancel01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, type Ref, useEffect, useId, useRef } from "react";
import { Button, type ButtonProps } from "@/components/arc/button/button";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { Switch } from "@/components/arc/switch/switch";
import { Tooltip } from "@/components/arc/tooltip/tooltip";
import { Icon } from "@/components/icon/icon";
import styles from "./settings-list.module.css";

/** A titled group of settings. Its rows share one bordered surface. */
export function SettingsGroup({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <div className={styles.heading}>
        <h2 id={id} className={styles.title}>
          {title}
        </h2>
        {description && <p className={styles.description}>{description}</p>}
      </div>
      <div className={styles.group}>{children}</div>
    </section>
  );
}

/** A round icon button named by its tooltip. */
export function IconAction({
  icon,
  label,
  ref,
  ...props
}: Omit<ButtonProps, "children" | "size" | "className" | "aria-label"> & {
  icon: IconSvgElement;
  label: string;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <Tooltip content={label}>
      <Button
        ref={ref}
        type="button"
        variant="ghost"
        size="sm"
        {...props}
        className={styles.iconAction}
        aria-label={label}
      >
        <Icon key={label} icon={icon} size={18} />
      </Button>
    </Tooltip>
  );
}

/** What a row reports after a change, read out when it appears. */
export type RowNotice = { tone: "success" | "danger"; text: string } | null;

type RowText = { label: string; hint?: ReactNode; notice?: RowNotice };

function Text({ id, label, hint, notice = null }: RowText & { id: string }) {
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
      {/* Always present, so assistive technology announces what is put in it. */}
      <span className={styles.notice} data-tone={notice?.tone} role="status">
        {notice?.text}
      </span>
    </div>
  );
}

/** One setting: what it is on the left, its value or control on the right. */
export function SettingsRow({
  children,
  leading,
  ...text
}: RowText & { leading?: ReactNode; children?: ReactNode }) {
  const id = useId();
  return (
    <div className={styles.row} role="group" aria-labelledby={id}>
      {leading}
      <Text id={id} {...text} />
      {children && <div className={styles.control}>{children}</div>}
    </div>
  );
}

/** An on or off setting that applies at once. */
export function SettingsSwitch({
  checked,
  onChange,
  disabled = false,
  ...text
}: RowText & { checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <div className={styles.row} data-inline>
      <Text id={id} {...text} />
      <Switch
        aria-labelledby={id}
        {...(text.hint ? { "aria-describedby": `${id}-hint` } : {})}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

/**
 * A setting that shows its value at rest and unfolds a form to change it. Opening focuses the
 * form's first field; closing returns focus to the pen. Escape closes it unless `busy`.
 */
export function SettingsEditRow({
  value,
  action,
  open,
  busy = false,
  onOpenChange,
  children,
  ...text
}: RowText & {
  value?: ReactNode;
  /** What the pen does, a verb such as "Change". The label completes its name. */
  action: string;
  open: boolean;
  busy?: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  const reduced = useReducedMotion();
  const trigger = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (open) form.current?.querySelector<HTMLElement>("input:not([tabindex='-1'])")?.focus();
    else trigger.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    <div className={styles.editRow}>
      <div className={styles.row} role="group" aria-labelledby={id}>
        <Text id={id} {...text} />
        <div className={styles.control}>
          {value && <span className={styles.value}>{value}</span>}
          <IconAction
            ref={trigger}
            icon={open ? Cancel01Icon : PencilEdit02Icon}
            // The label tells one row's pen from another's.
            label={`${open ? "Cancel" : action} ${text.label.toLowerCase()}`}
            aria-expanded={open}
            aria-controls={`${id}-form`}
            disabled={busy}
            onClick={() => onOpenChange(!open)}
          />
        </div>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="form"
            ref={form}
            id={`${id}-form`}
            className={styles.fold}
            initial={{ gridTemplateRows: "0fr", opacity: 0 }}
            // A track, not a measured height, so errors that appear while it unfolds still fit.
            animate={{ gridTemplateRows: "1fr", opacity: 1 }}
            exit={{ gridTemplateRows: "0fr", opacity: 0 }}
            transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || busy) return;
              event.stopPropagation();
              onOpenChange(false);
            }}
          >
            <div className={styles.foldInner}>
              <div className={styles.form}>{children}</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** A control too wide for a row's end, such as a slider. */
export function SettingsBlock({ children }: { children: ReactNode }) {
  return <div className={styles.block}>{children}</div>;
}
