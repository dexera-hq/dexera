import { Check, Loader2, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { forwardRef, type ReactNode } from "react";

import { m } from "@/lib/i18n";

import { Button, type ButtonProps } from "./base";

export type ButtonState = "idle" | "loading" | "success" | "error";

export interface StatefulButtonProps extends Omit<ButtonProps, "children"> {
  state?: ButtonState;
  children: ReactNode;
  loadingText?: ReactNode;
  successText?: ReactNode;
  errorText?: ReactNode;
  icon?: ReactNode;
}

export const StatefulButton = forwardRef<HTMLButtonElement, StatefulButtonProps>(
  function StatefulButton(
    {
      state = "idle",
      children,
      loadingText = m.common_loading(),
      successText = m.common_done(),
      errorText = m.common_retry(),
      icon,
      disabled,
      ...rest
    },
    ref,
  ) {
    const reduce = useReducedMotion();
    const busy = state === "loading";
    const content = {
      idle: children,
      loading: loadingText,
      success: successText,
      error: errorText,
    }[state];
    const stateIcon = {
      idle: icon,
      loading: <Loader2 className="size-4 animate-spin" />,
      success: <Check className="size-4" />,
      error: <X className="size-4" />,
    }[state];

    return (
      <Button ref={ref} disabled={disabled || busy} aria-busy={busy} {...rest}>
        <span aria-live="polite" className="relative inline-flex items-center justify-center gap-2">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={state}
              className="inline-flex items-center gap-2"
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8, filter: "blur(4px)" }}
            >
              {stateIcon}
              {content}
            </motion.span>
          </AnimatePresence>
        </span>
      </Button>
    );
  },
);
