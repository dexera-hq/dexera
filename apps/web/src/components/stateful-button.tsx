import { Check, Loader2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { m } from "@/lib/i18n";

import { useMotionPreference } from "./motion-provider";

export type ButtonState = "idle" | "loading" | "success" | "error";

export interface StatefulButtonProps extends Omit<React.ComponentProps<typeof Button>, "children"> {
  state?: ButtonState;
  children: ReactNode;
  loadingText?: ReactNode;
  successText?: ReactNode;
  errorText?: ReactNode;
  icon?: ReactNode;
}

export function StatefulButton({
  state = "idle",
  children,
  loadingText = m.common_loading(),
  successText = m.common_done(),
  errorText = m.common_retry(),
  icon,
  disabled,
  type = "button",
  ...props
}: StatefulButtonProps) {
  const reduceMotion = useMotionPreference();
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
    <Button type={type} disabled={disabled || busy} aria-busy={busy} {...props}>
      <span aria-live="polite" className="relative inline-flex items-center justify-center gap-2">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={state}
            className="inline-flex items-center gap-2"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
          >
            {stateIcon}
            {content}
          </motion.span>
        </AnimatePresence>
      </span>
    </Button>
  );
}
