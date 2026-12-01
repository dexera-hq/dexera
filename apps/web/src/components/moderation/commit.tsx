"use client";

import { API_LIMITS } from "@dexera/api-client";
import { Alert02Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useState } from "react";
import { Alert } from "@/components/arc/alert/alert";
import { Button } from "@/components/arc/button/button";
import { HoldToConfirm } from "@/components/arc/hold-to-confirm/hold-to-confirm";
import { Input } from "@/components/arc/input/input";
import { motionTokens } from "@/components/arc/lib/motion-tokens";
import { CooldownNotice } from "@/components/cooldown/cooldown";
import { Icon } from "@/components/icon/icon";
import { useSubmission } from "@/components/submission/use-submission";
import { overLimit } from "@/lib/text";
import styles from "./commit.module.css";
import type { Tone } from "./standing";

/** What a commit panel is about to do. */
export type Plan<T> = {
  /** Changes with what would be done. */
  key: string;
  /** Only what the button does not say, such as that it can't be undone. */
  text?: string;
  /** The button: what is done, without "Hold to". */
  label: string;
  done: string;
  tone: Tone;
  /** Held rather than pressed, for what cannot be taken back or shuts someone out. */
  hold: boolean;
  /** On the button when it is held. */
  icon?: IconSvgElement;
  /** Asks for a reason: only for what is done against someone. */
  asks?: boolean;
  run: (note: string) => Promise<T>;
};

/** Opens from nothing to its content's height, and back. */
export function Unfold({ open, children }: { open: boolean; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          className={styles.unfold}
          initial={reduced ? false : { height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0 }}
          transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Does a change, once pressed or held. Closed while nothing changes. */
export function Commit<T>({ plan, onDone }: { plan: Plan<T> | null; onDone: (result: T) => void }) {
  const [note, setNote] = useState("");
  // It keeps the last plan while it folds away.
  const [last, setLast] = useState(plan);
  if (plan && plan !== last && (plan.key !== last?.key || plan.run !== last.run)) setLast(plan);
  const shown = plan ?? last;
  const { pending, problems, limit, held, submit, reset } = useSubmission<"note">();
  if (!shown) return null;
  const run = () => {
    const problem = shown.asks ? overLimit(note, API_LIMITS.reason_chars) : null;
    void submit(
      problem ? { note: problem } : {},
      // What was typed for another plan does not follow to one that asks nothing.
      () => shown.run(shown.asks ? note : ""),
      (result) => {
        setNote("");
        reset();
        onDone(result);
      },
    );
  };
  return (
    <Unfold open={plan !== null}>
      <div className={styles.commit}>
        {shown.text && (
          <p className={styles.sentence} aria-live="polite">
            {shown.text}
          </p>
        )}
        {shown.asks && (
          <Input
            label="Reason (optional)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              // Not inside a form: Enter presses the button, unless it has to be held.
              if (event.key === "Enter" && !shown.hold && !event.nativeEvent.isComposing) run();
            }}
            maxLength={API_LIMITS.reason_chars * 2}
            autoComplete="off"
            {...(problems.note ? { error: problems.note } : {})}
          />
        )}
        <CooldownNotice {...limit} />
        {problems.form && !held && <Alert tone="danger" title={problems.form} />}
        {shown.hold ? (
          <HoldToConfirm
            className={styles.action}
            label={`Hold to ${shown.label.charAt(0).toLowerCase()}${shown.label.slice(1)}`}
            confirmedLabel={shown.done}
            icon={<Icon icon={shown.icon ?? Alert02Icon} size={18} />}
            tone={shown.tone === "danger" ? "danger" : "neutral"}
            duration={900}
            confirmed={pending}
            disabled={held}
            onConfirm={run}
          />
        ) : (
          <Button
            type="button"
            className={styles.action}
            loading={pending}
            disabled={held}
            focusableWhenDisabled
            onClick={run}
          >
            {shown.label}
          </Button>
        )}
      </div>
    </Unfold>
  );
}
